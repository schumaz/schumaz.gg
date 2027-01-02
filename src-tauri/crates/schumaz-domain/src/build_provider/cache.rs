use super::analytics::ChampionPositionsMap;
use super::analytics::aram::meta_catalog::MayhemAugmentMetaMap;
use super::ddragon::{
    apply_build_spells_for_queue_with_preference_and_locale,
    enrich_build_with_ddragon_for_queue_with_flash_key_and_locale,
};
use super::models::{ChampionBuild, DataDragonCache};
use super::query::BuildQuery;
use crate::models::{
    AppLocale, AramAugmentEntry, AramChampionRank, ArenaTierListResponse, FlashKeyPreference,
    RankedTierListResponse,
};
use crate::storage::{CacheEnvelope, DiskCacheHit, RamCacheEntry, TieredCache};
use std::path::{Path, PathBuf};
use std::sync::{Arc, OnceLock};
use std::time::Duration;

pub(crate) const BUILD_CACHE_TTL: Duration = Duration::from_secs(600);
/// Short L1 RAM TTL for stale-while-error fallbacks so transient network failures recover quickly.
pub(crate) const STALE_FALLBACK_RAM_TTL: Duration = Duration::from_secs(45);

/// L1 RAM stamp recording which `(ddragon_version, locale)` and meta catalog state an
/// `aram_augments` entry was already hydrated, validated, and healed against.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AramAugmentsHydrationStamp {
    pub ddragon_version: String,
    pub locale: AppLocale,
    pub ddragon_has_augments: bool,
    pub meta_healed: bool,
    pub has_top_tiers: bool,
}

/// L1 RAM payload for ARAM Mayhem augments paired with its optional hydration/healing stamp.
#[derive(Debug, Clone)]
pub struct CachedAramAugments {
    pub entries: Vec<AramAugmentEntry>,
    pub hydration: Option<AramAugmentsHydrationStamp>,
}

impl CachedAramAugments {
    pub fn unhydrated(entries: Vec<AramAugmentEntry>) -> Self {
        Self {
            entries,
            hydration: None,
        }
    }

    pub fn from_validated(
        entries: Vec<AramAugmentEntry>,
        ddragon: &DataDragonCache,
        locale: AppLocale,
        meta_healed: bool,
        is_valid: bool,
        has_top_tiers: bool,
    ) -> Self {
        let hydration = (is_valid && !ddragon.version.is_empty()).then(|| {
            AramAugmentsHydrationStamp {
                ddragon_version: ddragon.version.clone(),
                locale,
                ddragon_has_augments: !ddragon.arena_augments.is_empty(),
                meta_healed,
                has_top_tiers,
            }
        });
        Self { entries, hydration }
    }

    pub fn is_hot_for(
        &self,
        ddragon: &DataDragonCache,
        locale: AppLocale,
        needs_meta: bool,
        html_fallback_enabled: bool,
    ) -> bool {
        let Some(ref stamp) = self.hydration else {
            return false;
        };
        !ddragon.version.is_empty()
            && stamp.ddragon_version == ddragon.version
            && stamp.locale == locale
            && stamp.ddragon_has_augments == !ddragon.arena_augments.is_empty()
            && (!needs_meta || stamp.meta_healed)
            && (!html_fallback_enabled || stamp.has_top_tiers)
    }
}

/// Consolidated L1 RAM + L2 `.lz4` tiered caches + `Singleflight` coordinators for all build/tier-list data.
#[derive(Default)]
pub struct BuildProviderCaches {
    pub builds: TieredCache<String, ChampionBuild>,
    pub ranked_tiers: TieredCache<String, RankedTierListResponse>,
    pub arena_versions: TieredCache<String, Vec<String>>,
    pub arena_tiers: TieredCache<String, ArenaTierListResponse>,
    pub arena_builds: TieredCache<String, ChampionBuild>,
    pub aram_tiers: TieredCache<String, Vec<AramChampionRank>>,
    pub aram_augments: TieredCache<String, CachedAramAugments>,
    pub aram_augment_meta: TieredCache<String, Arc<MayhemAugmentMetaMap>>,
    pub positions: TieredCache<String, Arc<ChampionPositionsMap>>,
    pub opgg_versions: TieredCache<String, Vec<String>>,
}

impl BuildProviderCaches {
    /// Evicts every L1 RAM cache across builds, tier lists, augments, positions, and versions.
    pub fn clear_all(&self) {
        self.builds.clear_ram();
        self.ranked_tiers.clear_ram();
        self.arena_versions.clear_ram();
        self.arena_tiers.clear_ram();
        self.arena_builds.clear_ram();
        self.aram_tiers.clear_ram();
        self.aram_augments.clear_ram();
        self.aram_augment_meta.clear_ram();
        self.positions.clear_ram();
        self.opgg_versions.clear_ram();
    }

    /// Evicts heavy idle L1 RAM caches (tier lists, builds, augments, augment metadata, and positions)
    /// while keeping lightweight patch-version lists (`opgg_versions`, `arena_versions`) and `.lz4` disk caches intact.
    pub fn trim_idle_ram(&self) -> usize {
        self.builds.trim_ram()
            + self.ranked_tiers.trim_ram()
            + self.arena_tiers.trim_ram()
            + self.arena_builds.trim_ram()
            + self.aram_tiers.trim_ram()
            + self.aram_augments.trim_ram()
            + self.aram_augment_meta.trim_ram()
            + self.positions.trim_ram()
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
    let p_pos = crate::storage::sanitize_key_component(if pos.is_empty() { "auto" } else { pos.as_ref() });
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

/// Builds the L1 RAM enrichment stamp (`"<ddragon_version>|<locale>|<flash>"`), or `""` when uninitialized.
pub(crate) fn build_ram_enrichment_stamp(
    ddragon_version: &str, locale: AppLocale, flash_key: FlashKeyPreference,
) -> String {
    let ver = ddragon_version.trim();
    if ver.is_empty() {
        return String::new();
    }
    let fk = if matches!(flash_key, FlashKeyPreference::D) { "D" } else { "F" };
    format!("{ver}|{}|{fk}", locale.as_str())
}

/// Reuses a hot L1 RAM `ChampionBuild` when stamped for `(ddragon.version, locale, flash_key)`;
/// re-applies only spells if only `flash_key` changed, else runs full enrichment and updates RAM.
pub(crate) fn reconcile_ram_build_entry(
    cache: &TieredCache<String, ChampionBuild>, cache_key: &str, mut entry: RamCacheEntry<ChampionBuild>,
    ddragon: &DataDragonCache, locale: AppLocale, flash_key: FlashKeyPreference, queue_id: Option<i32>,
) -> ChampionBuild {
    let expected = build_ram_enrichment_stamp(&ddragon.version, locale, flash_key);
    if !expected.is_empty() && entry.stamp == expected {
        return entry.payload;
    }
    let prefix = format!("{}|{}|", ddragon.version.trim(), locale.as_str());
    if !expected.is_empty() && entry.stamp.starts_with(&prefix) {
        apply_build_spells_for_queue_with_preference_and_locale(
            &mut entry.payload, ddragon, flash_key, locale, queue_id,
        );
    } else {
        enrich_build_with_ddragon_for_queue_with_flash_key_and_locale(
            &mut entry.payload, ddragon, flash_key, locale, queue_id,
        );
    }
    if !expected.is_empty() {
        cache.insert_ram_at_with_ttl_and_stamp(
            cache_key.to_string(), entry.cached_at, entry.patch,
            entry.payload.clone(), entry.max_ttl, expected,
        );
    }
    entry.payload
}

/// Returns `true` when `cache_key` already holds a non-expired L1 RAM build without cloning.
pub(crate) fn has_fresh_ram_build(
    cache: &TieredCache<String, ChampionBuild>,
    cache_key: &String,
    ttl: Duration,
) -> bool {
    cache.get_ram_with(cache_key, Some(ttl), |_| Some(())).is_some()
}

pub(crate) fn enrich_cached_build(
    build: &mut ChampionBuild, query: &BuildQuery<'_>, ddragon_cache: &DataDragonCache,
) {
    enrich_build_with_ddragon_for_queue_with_flash_key_and_locale(
        build, ddragon_cache, query.flash_key, query.locale, Some(query.canonical_queue_id()),
    );
}

#[cfg(test)]
pub(crate) fn try_get_ram_cached_build(
    cache_key: &str, query: &BuildQuery<'_>, ddragon_cache: &DataDragonCache,
) -> Option<ChampionBuild> {
    let cache = &build_provider_caches().builds;
    let entry = cache.get_ram(&cache_key.to_string(), Some(BUILD_CACHE_TTL))?;
    Some(reconcile_ram_build_entry(
        cache, cache_key, entry, ddragon_cache,
        query.locale, query.flash_key, Some(query.canonical_queue_id()),
    ))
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

#[allow(clippy::result_large_err)]
pub(crate) fn try_get_fresh_disk_build(
    mut env: CacheEnvelope<ChampionBuild>,
    query: &BuildQuery<'_>,
    known_latest: Option<&str>,
    ddragon_cache: &DataDragonCache,
) -> Result<DiskCacheHit<ChampionBuild>, CacheEnvelope<ChampionBuild>> {
    let now_unix = query.effective_now_unix();
    if !crate::storage::is_envelope_fresh(
        env.created_at_unix,
        crate::storage::OPGG_CACHE_TTL_SECS,
        now_unix,
    ) {
        return Err(env);
    }

    let manual_patch = query.manual_patch_trimmed();
    if !is_disk_envelope_patch_valid(
        &env.patch,
        (!manual_patch.is_empty()).then_some(manual_patch),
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
    enrich_cached_build(&mut env.payload, query, ddragon_cache);
    let patch = env.payload.active_patch.clone();
    let ram_stamp = build_ram_enrichment_stamp(&ddragon_cache.version, query.locale, query.flash_key);
    Ok(DiskCacheHit {
        payload: env.payload,
        patch,
        ram_max_ttl,
        ram_stamp,
    })
}

#[cfg(test)]
#[path = "cache_tests.rs"]
mod tests;
