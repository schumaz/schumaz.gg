use super::super::client::OPGG_REST_API_BASE;
use crate::build_provider::cache::{
    build_provider_caches, build_ram_enrichment_stamp, disk_hit_fallback_ram_ttl,
    is_disk_envelope_patch_valid,
};
use crate::build_provider::ddragon::enrich_build_with_ddragon_for_queue_with_flash_key_and_locale;
use crate::build_provider::models::{ChampionBuild, DataDragonCache};
use crate::models::{AppLocale, ArenaTierListResponse, FlashKeyPreference, QUEUE_ARENA};
use crate::storage::TieredCache;
use std::path::{Path, PathBuf};
use std::time::Duration;

pub const ARENA_TIER_CACHE_TTL: Duration = Duration::from_secs(900);
pub const ARENA_BUILD_CACHE_TTL: Duration = Duration::from_secs(600);
pub const ARENA_VERSIONS_CACHE_TTL: Duration = Duration::from_secs(600);

pub fn arena_versions_file_path(dir: &Path) -> PathBuf {
    dir.join("versions.lz4")
}

pub fn arena_tier_list_file_path(
    dir: &Path,
    manual_patch: Option<&str>,
    patch_48h_protection: bool,
    locale: AppLocale,
) -> PathBuf {
    let pat = crate::storage::sanitize_key_component(manual_patch.unwrap_or("auto"));
    let prot = if patch_48h_protection { "p1" } else { "p0" };
    dir.join(format!("tier_{pat}_{prot}_{}.lz4", locale.as_str()))
}

pub fn arena_build_file_path(
    dir: &Path,
    champion_id: i32,
    manual_patch: Option<&str>,
    patch_48h_protection: bool,
    locale: AppLocale,
) -> PathBuf {
    let pat = crate::storage::sanitize_key_component(manual_patch.unwrap_or("auto"));
    let prot = if patch_48h_protection { "p1" } else { "p0" };
    dir.join(format!(
        "champ_{champion_id}_{pat}_{prot}_{}.lz4",
        locale.as_str()
    ))
}

pub(crate) fn arena_build_cache_key(
    rest_base: &str,
    champion_id: i32,
    manual_patch: Option<&str>,
    patch_48h_protection: bool,
    locale: AppLocale,
) -> String {
    format!(
        "{rest_base}:{champion_id}:{}:{patch_48h_protection}:{}",
        manual_patch.unwrap_or(""),
        locale.as_str()
    )
}

/// Validates a fresh L2 `.lz4` Arena champion build envelope against TTL and patch rules,
/// enriches it with DataDragon metadata for `locale`, and computes its RAM TTL/stamp.
#[allow(clippy::result_large_err)]
pub(crate) fn try_validate_fresh_arena_build_disk_envelope(
    mut env: crate::storage::CacheEnvelope<ChampionBuild>,
    manual_patch: Option<&str>,
    known_latest: Option<&str>,
    now_unix: u64,
    locale: AppLocale,
    ddragon: &DataDragonCache,
) -> Result<
    crate::storage::DiskCacheHit<ChampionBuild>,
    crate::storage::CacheEnvelope<ChampionBuild>,
> {
    if env.payload.item_blocks.is_empty()
        || !crate::storage::is_envelope_fresh(
            env.created_at_unix,
            crate::storage::OPGG_CACHE_TTL_SECS,
            now_unix,
        )
    {
        return Err(env);
    }
    if !is_disk_envelope_patch_valid(
        &env.patch,
        manual_patch,
        known_latest,
        env.payload.patch_fallback_applied,
        &env.payload.available_patches,
    ) {
        return Err(env);
    }
    let ram_max_ttl = disk_hit_fallback_ram_ttl(
        env.created_at_unix,
        now_unix,
        env.payload.patch_fallback_applied,
        &mut env.payload.patch_protection_remaining_hours,
    );
    enrich_build_with_ddragon_for_queue_with_flash_key_and_locale(
        &mut env.payload,
        ddragon,
        FlashKeyPreference::D,
        locale,
        Some(QUEUE_ARENA),
    );
    let ram_stamp = build_ram_enrichment_stamp(&ddragon.version, locale, FlashKeyPreference::D);
    Ok(crate::storage::DiskCacheHit {
        payload: env.payload,
        patch: env.patch,
        ram_max_ttl,
        ram_stamp,
    })
}

fn peek_latest_cached_arena_version_ram_in(
    cache: &TieredCache<String, Vec<String>>,
    rest_base: &str,
    ram_ttl: Duration,
) -> Option<String> {
    let cache_key = rest_base.to_string();
    cache.get_ram_with(&cache_key, Some(ram_ttl), |entry| {
        entry.payload.first().cloned()
    })
}

pub(super) fn peek_latest_cached_arena_version_in(
    cache: &TieredCache<String, Vec<String>>,
    rest_base: &str,
    arena_dir: Option<&Path>,
    ram_ttl: Duration,
    now_unix: u64,
) -> Option<String> {
    if let Some(first) = peek_latest_cached_arena_version_ram_in(cache, rest_base, ram_ttl) {
        return Some(first);
    }
    if let Some(dir) = arena_dir {
        let path = arena_versions_file_path(dir);
        if let Some(env) = cache.read_disk(&path) {
            let remaining_secs = crate::storage::envelope_remaining_secs(
                env.created_at_unix,
                crate::storage::VERSIONS_DISK_TTL_SECS,
                now_unix,
            );
            if remaining_secs > 0
                && let Some(first) = env
                    .payload
                    .first()
                    .filter(|v| !v.trim().is_empty())
                    .cloned()
            {
                let promoted_ttl = Duration::from_secs(remaining_secs).min(ram_ttl);
                if !promoted_ttl.is_zero() {
                    cache.promote_ram_with_ttl(
                        rest_base.to_string(),
                        Some(ram_ttl),
                        first.as_str(),
                        env.payload,
                        Some(promoted_ttl),
                    );
                }
                return Some(first);
            }
        }
    }
    None
}

/// Non-blocking peek at the latest known Arena patch from fresh RAM or disk `.lz4`,
/// promoting fresh disk hits back into RAM capped to the remaining disk TTL.
pub fn peek_latest_cached_arena_version() -> Option<String> {
    let dir = crate::storage::global_paths().map(|p| p.opgg_arena_dir.as_path());
    peek_latest_cached_arena_version_in(
        &build_provider_caches().arena_versions,
        OPGG_REST_API_BASE,
        dir,
        ARENA_VERSIONS_CACHE_TTL,
        crate::storage::now_unix_secs(),
    )
}

/// Async counterpart to [`peek_latest_cached_arena_version`]: serves warm L1 RAM hits inline
/// and offloads `.lz4` disk reads + RAM promotion to Tokio's blocking pool on RAM miss.
pub async fn peek_latest_cached_arena_version_async() -> Option<String> {
    if let Some(first) = peek_latest_cached_arena_version_ram_in(
        &build_provider_caches().arena_versions,
        OPGG_REST_API_BASE,
        ARENA_VERSIONS_CACHE_TTL,
    ) {
        return Some(first);
    }
    tokio::task::spawn_blocking(peek_latest_cached_arena_version)
        .await
        .ok()
        .flatten()
}

pub(crate) fn rehydrate_arena_tier_list_names(
    response: &mut ArenaTierListResponse,
    ddragon: &DataDragonCache,
) {
    for champ in &mut response.champions {
        if let Some(meta) = ddragon.champions.get(&champ.id) {
            champ.name = meta.display_name.clone();
            if !meta.icon_url.is_empty() {
                champ.icon_url = meta.icon_url.clone();
            }
        }
    }
}

/// Validates a fresh L2 `.lz4` Arena tier-list envelope against TTL and patch rules, rehydrates
/// champion names/icons, and computes any 48h patch-protection RAM TTL bound.
#[allow(clippy::result_large_err)]
pub(crate) fn try_validate_fresh_arena_disk_envelope(
    mut env: crate::storage::CacheEnvelope<ArenaTierListResponse>,
    manual_patch: Option<&str>,
    known_latest: Option<&str>,
    now_unix: u64,
    ddragon: &DataDragonCache,
) -> Result<
    crate::storage::DiskCacheHit<ArenaTierListResponse>,
    crate::storage::CacheEnvelope<ArenaTierListResponse>,
> {
    if env.payload.champions.is_empty()
        || !crate::storage::is_envelope_fresh(
            env.created_at_unix,
            crate::storage::OPGG_CACHE_TTL_SECS,
            now_unix,
        )
    {
        return Err(env);
    }
    if !crate::build_provider::cache::is_disk_envelope_patch_valid(
        &env.patch,
        manual_patch,
        known_latest,
        env.payload.patch_fallback_applied,
        &env.payload.available_patches,
    ) {
        return Err(env);
    }
    let ram_max_ttl = crate::build_provider::cache::disk_hit_fallback_ram_ttl(
        env.created_at_unix,
        now_unix,
        env.payload.patch_fallback_applied,
        &mut env.payload.patch_protection_remaining_hours,
    );
    rehydrate_arena_tier_list_names(&mut env.payload, ddragon);
    Ok(crate::storage::DiskCacheHit {
        payload: env.payload,
        patch: env.patch,
        ram_max_ttl,
        ram_stamp: ddragon.version.trim().to_string(),
    })
}

/// Pre-warms a valid (< 48h) Arena Tier List from `.lz4` disk into RAM on startup.
pub fn prewarm_arena_tier_list_from_dir(
    dir: &Path,
    patch_48h_protection: bool,
    locale: AppLocale,
    ddragon: &DataDragonCache,
) -> bool {
    let path = arena_tier_list_file_path(dir, None, patch_48h_protection, locale);
    let cache = &build_provider_caches().arena_tiers;
    let Some(env) = cache.read_disk(&path) else {
        return false;
    };
    let known_latest = peek_latest_cached_arena_version();
    let Ok(hit) = try_validate_fresh_arena_disk_envelope(
        env,
        None,
        known_latest.as_deref(),
        crate::storage::now_unix_secs(),
        ddragon,
    ) else {
        return false;
    };
    let cache_key = format!(
        "{}::{}:{}",
        OPGG_REST_API_BASE,
        patch_48h_protection,
        locale.as_str()
    );
    cache.insert_ram_with_ttl_and_stamp(cache_key, hit.patch, hit.payload, hit.ram_max_ttl, hit.ram_stamp);
    true
}
