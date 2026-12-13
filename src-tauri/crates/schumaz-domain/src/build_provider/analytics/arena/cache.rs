use super::super::client::OPGG_REST_API_BASE;
use crate::build_provider::cache::build_provider_caches;
use crate::build_provider::models::DataDragonCache;
use crate::models::{AppLocale, ArenaTierListResponse};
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

pub(super) fn peek_latest_cached_arena_version_in(
    cache: &TieredCache<String, Vec<String>>,
    rest_base: &str,
    arena_dir: Option<&Path>,
    ram_ttl: Duration,
    now_unix: u64,
) -> Option<String> {
    let cache_key = rest_base.to_string();
    if let Some(first) =
        cache.get_ram_with(&cache_key, Some(ram_ttl), |entry| entry.payload.first().cloned())
    {
        return Some(first);
    }
    if let Some(dir) = arena_dir {
        let path = arena_versions_file_path(dir);
        if let Some(env) = cache.read_disk(&path)
            && crate::storage::is_envelope_fresh(
                env.created_at_unix,
                crate::storage::VERSIONS_DISK_TTL_SECS,
                now_unix,
            )
        {
            return env.payload.first().cloned();
        }
    }
    None
}

/// Non-blocking peek at the latest known Arena patch from fresh RAM or disk `.lz4`.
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
pub(crate) fn try_validate_fresh_arena_disk_envelope(
    env: &crate::storage::CacheEnvelope<ArenaTierListResponse>,
    manual_patch: Option<&str>,
    now_unix: u64,
    ddragon: &DataDragonCache,
) -> Option<crate::storage::DiskCacheHit<ArenaTierListResponse>> {
    if env.payload.champions.is_empty()
        || !crate::storage::is_envelope_fresh(
            env.created_at_unix,
            crate::storage::OPGG_CACHE_TTL_SECS,
            now_unix,
        )
    {
        return None;
    }
    let known_latest = peek_latest_cached_arena_version();
    if !crate::build_provider::cache::is_disk_envelope_patch_valid(
        &env.patch,
        manual_patch,
        known_latest.as_deref(),
        env.payload.patch_fallback_applied,
        &env.payload.available_patches,
    ) {
        return None;
    }
    let mut payload = env.payload.clone();
    let ram_max_ttl = crate::build_provider::cache::disk_hit_fallback_ram_ttl(
        env.created_at_unix,
        now_unix,
        payload.patch_fallback_applied,
        &mut payload.patch_protection_remaining_hours,
    );
    rehydrate_arena_tier_list_names(&mut payload, ddragon);
    Some(crate::storage::DiskCacheHit {
        payload,
        patch: env.patch.clone(),
        ram_max_ttl,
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
    let Some(hit) = try_validate_fresh_arena_disk_envelope(
        &env,
        None,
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
    cache.insert_ram_with_ttl(cache_key, hit.patch, hit.payload, hit.ram_max_ttl);
    true
}
