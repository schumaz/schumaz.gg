use super::super::analytics::versions::peek_latest_cached_opgg_version_ram;
use super::super::models::DataDragonCache;
use super::disk::{is_persistable_ddragon_cache, persist_ddragon_arc_if_complete};
use super::fetch::{fetch_ddragon_versions, load_ddragon_bundle_for_version};
use super::patch_state::{
    BgPatchCheckGuard, is_ddragon_version_current, needs_ddragon_backfill,
    needs_item_tooltips_backfill, patch_state_snapshot, record_latest_known_version,
    record_version_check_attempt, should_recheck_current_patch,
};
use crate::models::AppLocale;
use std::collections::HashMap;
use std::path::Path;
use std::sync::{Arc, OnceLock, RwLock};
use std::time::Instant;

pub use super::disk::{
    DataDragonDiskBundle, ddragon_metadata_file_path, get_local_ddragon_cache_for_locale,
    hydrate_ddragon_from_dir, hydrate_ddragon_from_dir_async, load_ddragon_bundle_from_dir,
    load_ddragon_bundle_from_dir_async, prewarm_ddragon_from_disk, prewarm_ddragon_from_disk_async,
    save_ddragon_bundle_to_dir, save_ddragon_bundle_to_dir_async,
};

pub const DDRAGON_BASE_URL: &str = "https://ddragon.leagueoflegends.com";

pub static DDRAGON_CACHE: OnceLock<RwLock<HashMap<AppLocale, Arc<DataDragonCache>>>> =
    OnceLock::new();
static DDRAGON_FETCH_MUTEX: OnceLock<tokio::sync::Mutex<()>> = OnceLock::new();

pub fn get_ddragon_cache_store() -> &'static RwLock<HashMap<AppLocale, Arc<DataDragonCache>>> {
    DDRAGON_CACHE.get_or_init(|| RwLock::new(HashMap::new()))
}

/// Clears all DataDragon entries and patch metadata from L1 RAM.
pub fn clear_ddragon_ram_cache() {
    if let Ok(mut guard) = get_ddragon_cache_store().write() {
        guard.clear();
    }
    super::patch_state::clear_patch_state();
    super::fetch::clear_ddragon_versions_cooldown_for_base(DDRAGON_BASE_URL);
}

/// Evicts DataDragon L1 RAM entries for locales other than `active_locale` and shrinks capacity.
pub fn trim_inactive_ddragon_locales(active_locale: AppLocale) -> usize {
    if let Ok(mut guard) = get_ddragon_cache_store().write() {
        let before = guard.len();
        guard.retain(|locale, _| *locale == active_locale);
        let evicted = before.saturating_sub(guard.len());
        if evicted > 0 {
            guard.shrink_to_fit();
        }
        return evicted;
    }
    0
}

fn get_ddragon_fetch_mutex() -> &'static tokio::sync::Mutex<()> {
    DDRAGON_FETCH_MUTEX.get_or_init(|| tokio::sync::Mutex::new(()))
}

fn evict_stale_patch_ram_entries(current_version: &str) {
    if let Ok(mut guard) = get_ddragon_cache_store().write() {
        guard.retain(|_, cached| cached.version.trim() == current_version.trim());
    }
}

fn spawn_background_patch_check(client: &reqwest::Client, locale: AppLocale) {
    let Some(bg_guard) = BgPatchCheckGuard::try_claim(locale) else {
        return;
    };
    let bg_client = client.clone();
    tokio::spawn(async move {
        let _guard = bg_guard;
        let _ = refresh_ddragon_if_outdated(&bg_client, locale).await;
    });
}

pub async fn load_ddragon_bundle_from_base_url_for_locale(
    client: &reqwest::Client,
    base_url: &str,
    locale: AppLocale,
) -> Result<DataDragonDiskBundle, String> {
    let version = fetch_ddragon_versions(client, base_url).await?;
    load_ddragon_bundle_for_version(client, base_url, &version, locale).await
}

/// Loads the DataDragonCache for a specific `locale` from a base URL (mockable in tests).
pub async fn load_ddragon_cache_from_base_url_for_locale(
    client: &reqwest::Client,
    base_url: &str,
    locale: AppLocale,
) -> Result<DataDragonCache, String> {
    let bundle = load_ddragon_bundle_from_base_url_for_locale(client, base_url, locale).await?;
    Ok(bundle.ddragon)
}

/// Loads the DataDragonCache from a specific base URL (PT-BR default for backwards compatibility).
pub async fn load_ddragon_cache_from_base_url(
    client: &reqwest::Client,
    base_url: &str,
) -> Result<DataDragonCache, String> {
    load_ddragon_cache_from_base_url_for_locale(client, base_url, AppLocale::PtBr).await
}

/// Checks `/api/versions.json` and refreshes both RAM and `metadata_{locale}.lz4` whenever the current
/// patch changes or Arena / tooltip metadata needs backfilling.
/// Serialized by `DDRAGON_FETCH_MUTEX` to prevent concurrent network/disk races.
/// Evicts stale-patch locales from RAM and falls back to the existing cache on network errors (*Stale-While-Error*).
pub async fn refresh_ddragon_if_outdated_with_base(
    client: &reqwest::Client,
    base_url: &str,
    disk_dir: Option<&Path>,
    locale: AppLocale,
) -> Result<Arc<DataDragonCache>, String> {
    let fetch_guard = get_ddragon_fetch_mutex().lock().await;
    refresh_ddragon_if_outdated_with_base_locked(client, base_url, disk_dir, locale, &fetch_guard)
        .await
}

async fn refresh_ddragon_if_outdated_with_base_locked(
    client: &reqwest::Client,
    base_url: &str,
    disk_dir: Option<&Path>,
    locale: AppLocale,
    _fetch_guard: &tokio::sync::MutexGuard<'_, ()>,
) -> Result<Arc<DataDragonCache>, String> {
    let started = Instant::now();
    let detail = format!("locale={}", locale.as_str());
    let ram_cached = get_ddragon_cache_store()
        .read()
        .ok()
        .and_then(|g| g.get(&locale).cloned());
    let existing = match ram_cached {
        Some(cached) => Some(cached),
        None => match disk_dir {
            Some(dir) => hydrate_ddragon_from_dir_async(dir, locale).await,
            None => None,
        },
    };

    if base_url == DDRAGON_BASE_URL {
        record_version_check_attempt();
    }
    let version = match fetch_ddragon_versions(client, base_url).await {
        Ok(v) => v,
        Err(err) => {
            if base_url == DDRAGON_BASE_URL {
                record_version_check_attempt();
            }
            if let Some(cached) = existing {
                crate::logging::record_data_resolution(
                    "ddragon",
                    "stale_fallback",
                    started.elapsed().as_millis(),
                    &detail,
                );
                return Ok(cached);
            }
            return Err(err);
        }
    };

    if base_url == DDRAGON_BASE_URL {
        record_latest_known_version(&version);
    }
    evict_stale_patch_ram_entries(&version);

    if let Some(ref cached) = existing
        && cached.version == version
        && !needs_ddragon_backfill(cached, base_url == DDRAGON_BASE_URL)
    {
        return Ok(Arc::clone(cached));
    }

    match load_ddragon_bundle_for_version(client, base_url, &version, locale).await {
        Ok(bundle) => {
            let arc = Arc::new(bundle.ddragon);
            let persistable = persist_ddragon_arc_if_complete(disk_dir, locale, &arc).await;
            if !persistable
                && let Some(cached) = existing
                    .as_ref()
                    .filter(|c| c.version == version && is_persistable_ddragon_cache(c))
            {
                crate::logging::record_data_resolution(
                    "ddragon",
                    "stale_fallback",
                    started.elapsed().as_millis(),
                    &format!("{detail} version={version} incomplete_bundle"),
                );
                return Ok(Arc::clone(cached));
            }
            if let Ok(mut guard) = get_ddragon_cache_store().write() {
                guard.insert(locale, Arc::clone(&arc));
            }
            let source = if persistable {
                "network"
            } else {
                "network_partial"
            };
            crate::logging::record_data_resolution(
                "ddragon",
                source,
                started.elapsed().as_millis(),
                &format!("{detail} version={version}"),
            );
            Ok(arc)
        }
        Err(err) => {
            if let Some(cached) = existing {
                crate::logging::record_data_resolution(
                    "ddragon",
                    "stale_fallback",
                    started.elapsed().as_millis(),
                    &detail,
                );
                Ok(cached)
            } else {
                Err(err)
            }
        }
    }
}

pub async fn refresh_ddragon_if_outdated(
    client: &reqwest::Client,
    locale: AppLocale,
) -> Result<Arc<DataDragonCache>, String> {
    let dir = crate::storage::global_paths().map(|p| p.ddragon_dir.as_path());
    refresh_ddragon_if_outdated_with_base(client, DDRAGON_BASE_URL, dir, locale).await
}

/// Gets the cached DataDragon data for `locale` (RAM -> `.lz4` disk -> Riot CDN),
/// expiring cached entries automatically whenever the current patch changes.
pub async fn get_or_init_ddragon_cache_for_locale(
    client: &reqwest::Client,
    locale: AppLocale,
) -> Result<Arc<DataDragonCache>, String> {
    let started = Instant::now();
    let detail = format!("locale={}", locale.as_str());
    let patch_snap = patch_state_snapshot();
    let latest_opgg_patch = peek_latest_cached_opgg_version_ram("global");

    if let Ok(guard) = get_ddragon_cache_store().read()
        && let Some(cached) = guard.get(&locale)
        && is_ddragon_version_current(&cached.version, patch_snap.latest_known_version.as_deref())
    {
        if !is_persistable_ddragon_cache(cached)
            || needs_item_tooltips_backfill(cached)
            || should_recheck_current_patch(
                &cached.version,
                patch_snap.last_check_elapsed,
                patch_snap.last_attempt_elapsed,
                latest_opgg_patch.as_deref(),
            )
        {
            spawn_background_patch_check(client, locale);
        }
        crate::logging::metrics::record_cache_ram_hit();
        return Ok(Arc::clone(cached));
    }

    let init_guard = get_ddragon_fetch_mutex().lock().await;
    let patch_snap = patch_state_snapshot();
    if let Ok(guard) = get_ddragon_cache_store().read()
        && let Some(cached) = guard.get(&locale)
        && is_ddragon_version_current(&cached.version, patch_snap.latest_known_version.as_deref())
    {
        if !is_persistable_ddragon_cache(cached) || needs_item_tooltips_backfill(cached) {
            spawn_background_patch_check(client, locale);
        }
        crate::logging::metrics::record_cache_ram_hit();
        return Ok(Arc::clone(cached));
    }

    if let Some(disk_cached) = prewarm_ddragon_from_disk_async(locale).await {
        if !is_ddragon_version_current(
            &disk_cached.version,
            patch_snap.latest_known_version.as_deref(),
        ) {
            let dir = crate::storage::global_paths().map(|p| p.ddragon_dir.as_path());
            return refresh_ddragon_if_outdated_with_base_locked(
                client,
                DDRAGON_BASE_URL,
                dir,
                locale,
                &init_guard,
            )
            .await;
        }
        if !is_persistable_ddragon_cache(&disk_cached)
            || needs_item_tooltips_backfill(&disk_cached)
            || should_recheck_current_patch(
                &disk_cached.version,
                patch_snap.last_check_elapsed,
                patch_snap.last_attempt_elapsed,
                latest_opgg_patch.as_deref(),
            )
        {
            spawn_background_patch_check(client, locale);
        }
        crate::logging::record_data_resolution(
            "ddragon",
            "disk_hit",
            started.elapsed().as_millis(),
            &detail,
        );
        return Ok(disk_cached);
    }

    record_version_check_attempt();
    let bundle =
        load_ddragon_bundle_from_base_url_for_locale(client, DDRAGON_BASE_URL, locale).await?;
    let version = bundle.ddragon.version.clone();
    let loaded = Arc::new(bundle.ddragon);
    let disk_dir = crate::storage::global_paths().map(|p| p.ddragon_dir.as_path());
    let persistable = persist_ddragon_arc_if_complete(disk_dir, locale, &loaded).await;
    record_latest_known_version(&version);
    evict_stale_patch_ram_entries(&version);
    if let Ok(mut guard) = get_ddragon_cache_store().write() {
        guard.insert(locale, Arc::clone(&loaded));
    }
    let source = if persistable {
        "network"
    } else {
        "network_partial"
    };
    crate::logging::record_data_resolution(
        "ddragon",
        source,
        started.elapsed().as_millis(),
        &format!("{detail} version={version}"),
    );
    Ok(loaded)
}

/// Gets the cached DataDragon data for the active user locale (defaults to PT-BR).
pub async fn get_or_init_ddragon_cache(
    client: &reqwest::Client,
) -> Result<Arc<DataDragonCache>, String> {
    let locale = crate::lcu_injector::get_active_locale();
    get_or_init_ddragon_cache_for_locale(client, locale).await
}
