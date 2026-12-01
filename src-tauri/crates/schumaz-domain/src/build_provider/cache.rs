use super::analytics::ChampionPositionsMap;
use super::ddragon::enrich_build_with_ddragon_for_queue_with_flash_key_and_locale;
use super::models::{ChampionBuild, DataDragonCache};
use super::peek_latest_cached_opgg_version;
use super::query::BuildQuery;
use crate::models::{
    AramAugmentEntry, AramChampionRank, ArenaTierListResponse, RankedTierListResponse,
};
use crate::storage::{CacheEnvelope, TieredCache};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

pub(crate) const BUILD_CACHE_TTL: Duration = Duration::from_secs(600);

/// Consolidated L1 RAM + L2 `.lz4` tiered caches + `Singleflight` coordinators for all build/tier-list data.
#[derive(Default)]
pub struct BuildProviderCaches {
    pub builds: TieredCache<String, ChampionBuild>,
    pub ranked_tiers: TieredCache<String, RankedTierListResponse>,
    pub arena_versions: TieredCache<String, Vec<String>>,
    pub arena_tiers: TieredCache<String, ArenaTierListResponse>,
    pub arena_builds: TieredCache<String, ChampionBuild>,
    pub aram_tiers: TieredCache<String, Vec<AramChampionRank>>,
    pub aram_augments: TieredCache<String, Vec<AramAugmentEntry>>,
    pub(crate) aram_augment_supplements: Mutex<HashSet<String>>,
    clear_generation: AtomicU64,
    pub positions: TieredCache<String, ChampionPositionsMap>,
    pub opgg_versions: TieredCache<String, Vec<String>>,
}

impl BuildProviderCaches {
    /// Evicts every L1 RAM cache across builds, tier lists, augments, positions, and versions.
    pub fn clear_all(&self) {
        self.clear_generation.fetch_add(1, Ordering::AcqRel);
        self.builds.clear_ram();
        self.ranked_tiers.clear_ram();
        self.arena_versions.clear_ram();
        self.arena_tiers.clear_ram();
        self.arena_builds.clear_ram();
        self.aram_tiers.clear_ram();
        self.aram_augments.clear_ram();
        self.positions.clear_ram();
        self.opgg_versions.clear_ram();
    }

    pub(crate) fn clear_generation(&self) -> u64 {
        self.clear_generation.load(Ordering::Acquire)
    }

    /// Evicts heavy idle L1 RAM caches (tier lists, builds, augments, and positions) while keeping
    /// lightweight patch-version lists (`opgg_versions`, `arena_versions`) and `.lz4` disk caches intact.
    pub fn trim_idle_ram(&self) -> usize {
        self.builds.trim_ram()
            + self.ranked_tiers.trim_ram()
            + self.arena_tiers.trim_ram()
            + self.arena_builds.trim_ram()
            + self.aram_tiers.trim_ram()
            + self.aram_augments.trim_ram()
            + self.positions.trim_ram()
    }

    pub(crate) fn try_claim_aram_augment_supplement(&self, key: &str) -> bool {
        self.aram_augment_supplements
            .lock()
            .map(|mut guard| guard.insert(key.to_string()))
            .unwrap_or(false)
    }

    pub(crate) fn release_aram_augment_supplement(&self, key: &str) {
        if let Ok(mut guard) = self.aram_augment_supplements.lock() {
            guard.remove(key);
        }
    }
}

static BUILD_PROVIDER_CACHES: OnceLock<BuildProviderCaches> = OnceLock::new();

/// Returns the single global registry of tiered caches for `build_provider`.
pub fn build_provider_caches() -> &'static BuildProviderCaches {
    BUILD_PROVIDER_CACHES.get_or_init(BuildProviderCaches::default)
}

pub fn build_cache_file_path_for(dir: &Path, query: &BuildQuery<'_>) -> PathBuf {
    let pos = query.pos_cache_key();
    let manual_patch = query.manual_patch_trimmed();
    let p_pos = crate::storage::sanitize_key_component(if pos.is_empty() { "auto" } else { pos });
    let p_tier = crate::storage::sanitize_key_component(query.target_tier());
    let p_reg = crate::storage::sanitize_key_component(query.target_region());
    let p_pat = crate::storage::sanitize_key_component(if manual_patch.is_empty() {
        "auto"
    } else {
        manual_patch
    });
    let prot = if query.patch_48h_protection {
        "p1"
    } else {
        "p0"
    };
    dir.join(format!(
        "build_{}_{}_{p_pos}_{p_tier}_{p_reg}_{p_pat}_{prot}_{}.lz4",
        query.champion_id,
        query.canonical_queue_id(),
        query.locale.as_str()
    ))
}

pub(crate) fn try_get_ram_cached_build(
    cache_key: &str,
    query: &BuildQuery<'_>,
    ddragon_cache: &DataDragonCache,
) -> Option<ChampionBuild> {
    let key = cache_key.to_string();
    let entry = build_provider_caches()
        .builds
        .get_ram(&key, Some(BUILD_CACHE_TTL))?;
    let mut build = entry.payload;
    enrich_build_with_ddragon_for_queue_with_flash_key_and_locale(
        &mut build,
        ddragon_cache,
        query.flash_key,
        query.locale,
        Some(query.canonical_queue_id()),
    );
    Some(build)
}

pub(crate) fn load_disk_build_envelope(
    query: &BuildQuery<'_>,
) -> Option<CacheEnvelope<ChampionBuild>> {
    query.builds_dir.and_then(|dir| {
        let path = build_cache_file_path_for(dir, query);
        build_provider_caches().builds.read_disk(&path)
    })
}

/// Computes `(disk_created_at_unix, ram_max_ttl)` for an OP.GG payload so that envelopes written
/// with `patch_fallback_applied == true` expire at the exact `remaining_seconds` of the 48h window
/// (or `FALLBACK_UNKNOWN_WINDOW_TTL_SECS` when no window timestamp was available).
pub(crate) fn fallback_aware_cache_timing(
    now_unix: u64,
    patch_fallback_applied: bool,
    remaining_seconds: Option<u64>,
) -> (u64, Option<Duration>) {
    if !patch_fallback_applied {
        return (now_unix, None);
    }
    let effective_ttl = remaining_seconds
        .unwrap_or(crate::storage::FALLBACK_UNKNOWN_WINDOW_TTL_SECS)
        .min(crate::storage::OPGG_CACHE_TTL_SECS);
    let created_at = crate::storage::envelope_created_at_for_ttl(
        now_unix,
        crate::storage::OPGG_CACHE_TTL_SECS,
        effective_ttl,
    );
    (created_at, Some(Duration::from_secs(effective_ttl)))
}

/// Refreshes `patch_protection_remaining_hours` (when present) and returns the L1 RAM `max_ttl`
/// bound for a fresh `.lz4` disk envelope loaded at `now_unix`.
pub(crate) fn disk_hit_fallback_ram_ttl(
    env_created_at_unix: u64,
    now_unix: u64,
    patch_fallback_applied: bool,
    remaining_hours: &mut Option<u32>,
) -> Option<Duration> {
    if !patch_fallback_applied {
        return None;
    }
    let remaining_secs = crate::storage::envelope_remaining_secs(
        env_created_at_unix,
        crate::storage::OPGG_CACHE_TTL_SECS,
        now_unix,
    );
    if remaining_hours.is_some() {
        *remaining_hours = Some(remaining_secs.div_ceil(3600) as u32);
    }
    Some(Duration::from_secs(remaining_secs))
}

/// Validates whether a fresh `.lz4` envelope's patch matches the requested manual override or
/// latest known live patch (invalidating fallback envelopes if a newer patch has since released).
pub(crate) fn is_disk_envelope_patch_valid(
    env_patch: &str,
    manual_patch: Option<&str>,
    known_latest: Option<&str>,
    patch_fallback_applied: bool,
    available_patches: &[String],
) -> bool {
    if let Some(manual) = manual_patch.map(str::trim).filter(|s| !s.is_empty()) {
        return env_patch == manual;
    }
    let Some(latest) = known_latest else {
        return true;
    };
    if patch_fallback_applied {
        available_patches
            .first()
            .map(String::as_str)
            .is_none_or(|p| p == latest)
    } else {
        env_patch == latest
    }
}

pub(crate) fn try_get_fresh_disk_build(
    env: &CacheEnvelope<ChampionBuild>,
    query: &BuildQuery<'_>,
    ddragon_cache: &DataDragonCache,
) -> Option<(ChampionBuild, Option<Duration>)> {
    let now_unix = query.effective_now_unix();
    if !crate::storage::is_envelope_fresh(
        env.created_at_unix,
        crate::storage::OPGG_CACHE_TTL_SECS,
        now_unix,
    ) {
        return None;
    }

    let manual_patch = query.manual_patch_trimmed();
    let known_latest = peek_latest_cached_opgg_version(query.target_region());
    if !is_disk_envelope_patch_valid(
        &env.patch,
        (!manual_patch.is_empty()).then_some(manual_patch),
        known_latest.as_deref(),
        env.payload.patch_fallback_applied,
        &env.payload.available_patches,
    ) {
        return None;
    }

    let mut build = env.payload.clone();
    let ram_max_ttl = disk_hit_fallback_ram_ttl(
        env.created_at_unix,
        now_unix,
        build.patch_fallback_applied,
        &mut build.patch_protection_remaining_hours,
    );
    enrich_build_with_ddragon_for_queue_with_flash_key_and_locale(
        &mut build,
        ddragon_cache,
        query.flash_key,
        query.locale,
        Some(query.canonical_queue_id()),
    );
    Some((build, ram_max_ttl))
}

pub(crate) fn store_ram_cached_build(
    cache_key: String,
    patch: &str,
    build: &ChampionBuild,
    max_ttl: Option<Duration>,
) {
    build_provider_caches()
        .builds
        .insert_ram_with_ttl(cache_key, patch, build.clone(), max_ttl);
}

pub(crate) fn store_disk_build(
    dir: &Path,
    query: &BuildQuery<'_>,
    effective_patch: &str,
    build: &ChampionBuild,
    created_at_unix: u64,
) {
    let cache_file_path = build_cache_file_path_for(dir, query);
    let _ = build_provider_caches()
        .builds
        .write_disk_at(&cache_file_path, effective_patch, build, created_at_unix);
}

#[cfg(test)]
#[path = "cache_tests.rs"]
mod tests;
