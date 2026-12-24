mod ram_cache;

use std::path::{Path, PathBuf};
use std::sync::Arc;

use crate::build_provider;
use crate::models::{AppLocale, CachedProfileResult, DataDragonCache, PlayerProfile};

pub use ram_cache::MAX_PROFILE_RAM_ENTRIES;
use ram_cache::{
    ProfileRamCache, entry_needs_relocalization, global_profile_ram_cache,
    to_cached_profile_result,
};

use super::masteries_parser::localized_unknown_champion_name;
use super::match_metadata::{
    collect_matches_augment_metadata, collect_matches_item_metadata, collect_matches_rune_metadata,
    collect_matches_spell_metadata, heal_match_icons_from_ddragon,
};
use super::queue_mapper::relocalize_queue_mode_label;
use super::ranked_parser::{
    translate_optional_ranked_tier_for_locale, translate_ranked_tier_for_locale,
};
use super::skins::{
    ensure_skins_hydrated_from_dir, lookup_cached_skin_name,
    resolve_background_splash_urls_for_locale,
};

pub fn profile_cache_file_path(dir: &Path, summoner_id: u64) -> PathBuf {
    dir.join(format!("summoner_{summoner_id}.lz4"))
}

pub fn save_profile_to_dir(dir: &Path, profile: &PlayerProfile, patch: &str) -> Result<(), String> {
    if profile.summoner.summoner_id == 0 {
        return Ok(());
    }
    let path = profile_cache_file_path(dir, profile.summoner.summoner_id);
    crate::storage::write_lz4_envelope(&path, patch, profile)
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

/// Re-localizes cached ranked tier labels, queue mode labels, champion names,
/// item/rune/spell/augment tooltip metadata, and cached skin name in-memory when switching UI language without waiting on LCU.
pub fn relocalize_player_profile(
    profile: &mut PlayerProfile,
    locale: AppLocale,
    ddragon: Option<&DataDragonCache>,
) {
    for stat in &mut profile.ranked_stats {
        stat.tier_label = translate_ranked_tier_for_locale(&stat.tier, locale);
        stat.highest_tier_label = translate_optional_ranked_tier_for_locale(&stat.highest_tier, locale);
        stat.previous_season_tier_label =
            translate_optional_ranked_tier_for_locale(&stat.previous_season_tier, locale);
    }
    if let Some(ch) = &mut profile.challenges {
        ch.overall_level_label = translate_optional_ranked_tier_for_locale(&ch.overall_level, locale);
    }

    for m in &mut profile.recent_matches {
        m.game_mode_label = relocalize_queue_mode_label(m.queue_id, &m.game_mode_key, locale);
        if let Some(cache) = ddragon
            && let Some(champ) = cache.champions.get(&m.champion_id)
        {
            m.champion_name = champ.display_name.clone();
        }
    }

    for mastery in profile
        .top_masteries
        .iter_mut()
        .chain(profile.all_masteries.iter_mut())
    {
        if let Some(champ) = ddragon.and_then(|c| c.champions.get(&mastery.champion_id)) {
            mastery.champion_name = champ.display_name.clone();
            if mastery.champion_icon_url.is_empty() && !champ.icon_url.is_empty() {
                mastery.champion_icon_url = champ.icon_url.clone();
            }
        } else if mastery.champion_name.is_empty()
            || mastery.champion_name.starts_with("Campeão ")
            || mastery.champion_name.starts_with("Champion ")
        {
            mastery.champion_name = localized_unknown_champion_name(mastery.champion_id, locale);
        }
    }

    if let Some(cache) = ddragon {
        if profile.profile_icon_url.is_empty()
            && profile.summoner.profile_icon_id > 0
            && !cache.version.trim().is_empty()
        {
            profile.profile_icon_url = format!(
                "https://ddragon.leagueoflegends.com/cdn/{}/img/profileicon/{}.png",
                cache.version.trim(),
                profile.summoner.profile_icon_id
            );
        }
        heal_match_icons_from_ddragon(&mut profile.recent_matches, cache, locale);
        if !cache.items.is_empty() {
            profile.item_metadata =
                collect_matches_item_metadata(&profile.recent_matches, &cache.items);
        }
        if !cache.runes.is_empty() {
            profile.rune_metadata =
                collect_matches_rune_metadata(&profile.recent_matches, &cache.runes);
        }
        if !cache.spells.is_empty() {
            profile.spell_metadata =
                collect_matches_spell_metadata(&profile.recent_matches, cache, locale);
        }
        if !cache.arena_augments.is_empty() {
            profile.augment_metadata =
                collect_matches_augment_metadata(&profile.recent_matches, &cache.arena_augments);
        }
    }

    let cached_skin = lookup_cached_skin_name(locale, profile.background_skin_id);
    if let Some(skin_name) = cached_skin {
        profile.background_skin_name = skin_name;
    }
    if profile.background_skin_id > 0
        && let Some(cache) = ddragon
    {
        let (splash_url, fallback_url, default_label, _, _) =
            resolve_background_splash_urls_for_locale(profile.background_skin_id, cache, locale);
        if profile.background_splash_url.is_empty() {
            profile.background_splash_url = splash_url;
        }
        if profile.background_splash_fallback_url.is_empty() {
            profile.background_splash_fallback_url = fallback_url;
        }
        if profile.background_skin_name.is_empty()
            || profile.background_skin_name.ends_with("(Clássica)")
            || profile.background_skin_name.ends_with("(Classic)")
        {
            profile.background_skin_name = default_label;
        }
    }
}

fn lookup_ddragon_ram_only(locale: AppLocale) -> Option<Arc<DataDragonCache>> {
    build_provider::get_ddragon_cache_store()
        .read()
        .ok()
        .and_then(|g| g.get(&locale).cloned())
}

fn lookup_profile_ram_only(
    ram_cache: &ProfileRamCache,
    summoner_id: u64,
    locale: AppLocale,
    now_unix: u64,
    dd_ram: Option<&DataDragonCache>,
) -> Option<CachedProfileResult> {
    let entry = ram_cache.get_raw(summoner_id, now_unix)?;
    if entry.ddragon_version.is_empty() && dd_ram.is_none() {
        return None;
    }
    let cached_skin_name = lookup_cached_skin_name(locale, entry.profile.background_skin_id);
    if entry_needs_relocalization(&entry, locale, dd_ram, cached_skin_name.as_deref()) {
        return None;
    }
    Some(to_cached_profile_result(
        entry.profile,
        entry.created_at_unix,
        now_unix,
    ))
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
        let cached_skin_name = lookup_cached_skin_name(locale, entry.profile.background_skin_id);
        let needs_disk_ddragon = entry.ddragon_version.is_empty() && dd_ram.is_none();
        if !needs_disk_ddragon
            && !entry_needs_relocalization(
                &entry,
                locale,
                dd_ram.as_deref(),
                cached_skin_name.as_deref(),
            )
        {
            return Some(to_cached_profile_result(
                entry.profile,
                entry.created_at_unix,
                now_unix,
            ));
        }

        ensure_skins_hydrated_from_dir(ddragon_dir, locale);
        let dd_cache = dd_ram.or_else(|| load_ddragon_disk(locale));
        let mut profile = entry.profile;
        relocalize_player_profile(&mut profile, locale, dd_cache.as_deref());
        let dd_ver = dd_cache.as_deref().map(|d| d.version.as_str()).unwrap_or("");
        ram_cache.insert(profile.clone(), entry.created_at_unix, locale, dd_ver, now_unix);
        return Some(to_cached_profile_result(profile, entry.created_at_unix, now_unix));
    }

    ensure_skins_hydrated_from_dir(ddragon_dir, locale);
    let mut cached = load_profile_from_dir(profile_dir, summoner_id, now_unix)?;
    let dd_cache = lookup_ddragon_ram(locale).or_else(|| load_ddragon_disk(locale));
    relocalize_player_profile(&mut cached.profile, locale, dd_cache.as_deref());
    let dd_ver = dd_cache.as_deref().map(|d| d.version.as_str()).unwrap_or("");
    ram_cache.insert(cached.profile.clone(), cached.created_at_unix, locale, dd_ver, now_unix);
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

/// Inserts or updates a localized `PlayerProfile` snapshot in the L1 RAM cache.
pub fn store_profile_in_ram(
    profile: PlayerProfile,
    created_at_unix: u64,
    locale: AppLocale,
    ddragon_version: &str,
) {
    let now = crate::storage::now_unix_secs();
    global_profile_ram_cache().insert(profile, created_at_unix, locale, ddragon_version, now);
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

/// Evicts profile-owned L1 RAM caches (`PlayerProfile` snapshots and localized skin names)
/// while preserving `.lz4` disk caches.
pub fn trim_profile_ram_caches() -> usize {
    global_profile_ram_cache().trim() + super::skins::trim_skins_ram_cache()
}

/// Clears all profile-owned L1 RAM caches (`PlayerProfile` snapshots and localized skin names).
pub fn clear_profile_ram_caches() {
    let _ = trim_profile_ram_caches();
}

#[cfg(test)]
#[path = "cache_tests.rs"]
mod tests;

#[cfg(test)]
#[path = "cache/ram_cache_tests.rs"]
mod ram_cache_tests;
