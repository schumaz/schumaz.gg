mod ram_cache;
mod relocalize;
mod scoreboard_cache;

use std::path::{Path, PathBuf};
use std::sync::Arc;

use crate::build_provider;
use crate::models::{
    AppLocale, CachedProfileResult, DataDragonCache, MatchScoreboardDetail, PlayerProfile,
};

pub(super) use ram_cache::FreshProfileRamLookup;
pub use ram_cache::MAX_PROFILE_RAM_ENTRIES;
use ram_cache::{
    ProfileRamCache, entry_is_localized_for, global_profile_ram_cache,
    lookup_fresh_profile_ram_only, lookup_profile_ram_only, to_cached_profile_result,
};
pub use relocalize::relocalize_player_profile;
pub use scoreboard_cache::MAX_SCOREBOARD_RAM_ENTRIES;
pub(super) use scoreboard_cache::{ScoreboardRamCache, global_scoreboard_ram_cache};

use super::skins::ensure_skins_hydrated_from_dir;

pub fn profile_cache_file_path(dir: &Path, summoner_id: u64) -> PathBuf {
    dir.join(format!("summoner_{summoner_id}.lz4"))
}

struct ArcPlayerProfile(Arc<PlayerProfile>);

impl serde::Serialize for ArcPlayerProfile {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        self.0.serialize(serializer)
    }
}

pub fn save_profile_to_dir(dir: &Path, profile: &PlayerProfile, patch: &str) -> Result<(), String> {
    if profile.summoner.summoner_id == 0 {
        return Ok(());
    }
    let path = profile_cache_file_path(dir, profile.summoner.summoner_id);
    crate::storage::write_lz4_envelope(&path, patch, profile)
}

pub async fn save_profile_to_dir_async(
    dir: &Path,
    profile: Arc<PlayerProfile>,
    patch: &str,
) -> Result<(), String> {
    if profile.summoner.summoner_id == 0 {
        return Ok(());
    }
    let path = profile_cache_file_path(dir, profile.summoner.summoner_id);
    crate::storage::write_lz4_envelope_async(&path, patch, ArcPlayerProfile(profile)).await
}

pub(super) fn spawn_save_profile_to_dir(
    dir: PathBuf,
    profile: Arc<PlayerProfile>,
    patch: String,
) -> tokio::task::JoinHandle<Result<(), String>> {
    tokio::spawn(async move { save_profile_to_dir_async(&dir, profile, &patch).await })
}

pub fn load_profile_from_dir(
    dir: &Path,
    summoner_id: u64,
    now_unix: u64,
) -> Option<CachedProfileResult> {
    if summoner_id == 0 {
        return None;
    }
    let path = profile_cache_file_path(dir, summoner_id);
    let env = crate::storage::read_lz4_envelope::<PlayerProfile>(&path)?;
    if !crate::storage::is_envelope_fresh(
        env.created_at_unix,
        crate::storage::PROFILE_CACHE_TTL_SECS,
        now_unix,
    ) {
        return None;
    }
    let is_stale = !crate::storage::is_envelope_fresh(
        env.created_at_unix,
        crate::storage::PROFILE_SWR_SECS,
        now_unix,
    );
    Some(CachedProfileResult {
        profile: env.payload,
        created_at_unix: env.created_at_unix,
        is_stale,
    })
}

fn lookup_ddragon_ram_only(locale: AppLocale) -> Option<Arc<DataDragonCache>> {
    build_provider::get_ddragon_cache_store()
        .read()
        .ok()
        .and_then(|g| g.get(&locale).cloned())
}

#[allow(clippy::too_many_arguments)]
fn get_or_load_profile_with_cache<FRam, FDisk>(
    ram_cache: &ProfileRamCache,
    profile_dir: &Path,
    ddragon_dir: &Path,
    summoner_id: u64,
    locale: AppLocale,
    now_unix: u64,
    lookup_ddragon_ram: FRam,
    load_ddragon_disk: FDisk,
) -> Option<CachedProfileResult>
where
    FRam: FnOnce(AppLocale) -> Option<Arc<DataDragonCache>>,
    FDisk: FnOnce(AppLocale) -> Option<Arc<DataDragonCache>>,
{
    if summoner_id == 0 {
        return None;
    }

    if let Some(entry) = ram_cache.get_raw(summoner_id, now_unix) {
        let dd_ram = lookup_ddragon_ram(locale);
        if entry_is_localized_for(&entry, locale, dd_ram.as_deref()) {
            return Some(to_cached_profile_result(
                (*entry.profile).clone(),
                entry.created_at_unix,
                now_unix,
            ));
        }

        ensure_skins_hydrated_from_dir(ddragon_dir, locale);
        let dd_cache = dd_ram.or_else(|| load_ddragon_disk(locale));
        let mut profile = (*entry.profile).clone();
        relocalize_player_profile(&mut profile, locale, dd_cache.as_deref());
        let dd_ver = dd_cache.as_deref().map(|d| d.version.as_str()).unwrap_or("");
        ram_cache.insert(
            Arc::new(profile.clone()),
            entry.created_at_unix,
            locale,
            dd_ver,
            now_unix,
        );
        return Some(to_cached_profile_result(profile, entry.created_at_unix, now_unix));
    }

    ensure_skins_hydrated_from_dir(ddragon_dir, locale);
    let mut cached = load_profile_from_dir(profile_dir, summoner_id, now_unix)?;
    let dd_cache = lookup_ddragon_ram(locale).or_else(|| load_ddragon_disk(locale));
    relocalize_player_profile(&mut cached.profile, locale, dd_cache.as_deref());
    let dd_ver = dd_cache.as_deref().map(|d| d.version.as_str()).unwrap_or("");
    ram_cache.insert(
        Arc::new(cached.profile.clone()),
        cached.created_at_unix,
        locale,
        dd_ver,
        now_unix,
    );
    Some(cached)
}

/// Non-blocking pure-RAM L1 lookup for `summoner_id` in `locale`.
/// Returns `None` on L1 miss, expiry, or when disk-backed relocalization is required.
pub fn lookup_cached_profile_ram(
    summoner_id: u64,
    locale: AppLocale,
) -> Option<CachedProfileResult> {
    let now = crate::storage::now_unix_secs();
    let dd_ram = lookup_ddragon_ram_only(locale);
    lookup_profile_ram_only(
        global_profile_ram_cache(),
        summoner_id,
        locale,
        now,
        dd_ram.as_deref(),
    )
}

/// Non-blocking pure-RAM probe that checks freshness (`!is_stale`), locale, DataDragon version,
/// and cached skin name under the read lock before cloning `PlayerProfile`.
pub(super) fn lookup_fresh_profile_ram(
    summoner_id: u64,
    locale: AppLocale,
) -> FreshProfileRamLookup {
    let now = crate::storage::now_unix_secs();
    let dd_ram = lookup_ddragon_ram_only(locale);
    lookup_fresh_profile_ram_only(
        global_profile_ram_cache(),
        summoner_id,
        locale,
        now,
        dd_ram.as_deref(),
    )
}

/// Inserts or updates a localized `PlayerProfile` snapshot in the L1 RAM cache.
pub fn store_profile_in_ram(
    profile: impl Into<Arc<PlayerProfile>>,
    created_at_unix: u64,
    locale: AppLocale,
    ddragon_version: &str,
) {
    let now = crate::storage::now_unix_secs();
    global_profile_ram_cache().insert(
        profile.into(),
        created_at_unix,
        locale,
        ddragon_version,
        now,
    );
}

pub fn get_cached_profile_for_summoner_id(
    summoner_id: u64,
    locale: AppLocale,
) -> Option<CachedProfileResult> {
    let paths = crate::storage::global_paths()?;
    let now = crate::storage::now_unix_secs();
    get_or_load_profile_with_cache(
        global_profile_ram_cache(),
        &paths.profile_dir,
        &paths.ddragon_dir,
        summoner_id,
        locale,
        now,
        lookup_ddragon_ram_only,
        build_provider::ddragon::prewarm_ddragon_from_disk,
    )
}

pub fn get_cached_profile_for_last_summoner(locale: AppLocale) -> Option<CachedProfileResult> {
    let last_id = crate::storage::get_global_settings()
        .navigation
        .last_summoner_id?;
    get_cached_profile_for_summoner_id(last_id, locale)
}

/// Prewarms the last known summoner's `.lz4` profile from disk into the L1 RAM cache.
pub fn prewarm_last_profile_from_disk(locale: AppLocale) -> bool {
    get_cached_profile_for_last_summoner(locale).is_some()
}

/// Non-blocking pure-RAM L1 lookup for a cached match scoreboard by `(game_id, locale)`.
pub fn lookup_cached_scoreboard_ram(
    game_id: u64,
    locale: AppLocale,
) -> Option<Arc<MatchScoreboardDetail>> {
    global_scoreboard_ram_cache().get(game_id, locale)
}

/// Non-blocking pure-RAM L1 lookup for a cached match scoreboard in the active UI locale.
pub fn lookup_cached_scoreboard_ram_for_active_locale(
    game_id: u64,
) -> Option<MatchScoreboardDetail> {
    let locale = crate::lcu_injector::get_active_locale();
    lookup_cached_scoreboard_ram(game_id, locale).map(|detail| (*detail).clone())
}

/// Inserts or updates a completed match scoreboard in the bounded L1 LRU cache.
pub fn store_scoreboard_in_ram(
    game_id: u64,
    locale: AppLocale,
    detail: impl Into<Arc<MatchScoreboardDetail>>,
) {
    global_scoreboard_ram_cache().insert(game_id, locale, detail.into());
}

/// Evicts profile-owned L1 RAM caches (`PlayerProfile` snapshots, match scoreboards,
/// and localized skin names) while preserving `.lz4` disk caches.
pub fn trim_profile_ram_caches() -> usize {
    global_profile_ram_cache().trim()
        + global_scoreboard_ram_cache().trim()
        + super::skins::trim_skins_ram_cache()
}

/// Clears all profile-owned L1 RAM caches (`PlayerProfile` snapshots, match scoreboards,
/// and localized skin names).
pub fn clear_profile_ram_caches() {
    let _ = trim_profile_ram_caches();
}

#[cfg(test)]
#[path = "cache_tests.rs"]
mod tests;

#[cfg(test)]
#[path = "cache/ram_cache_tests.rs"]
mod ram_cache_tests;
