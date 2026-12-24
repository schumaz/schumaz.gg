use super::super::analytics::versions::derive_patch_major_minor;
use super::super::items::snapshot_dynamic_item_classifications;
use super::super::models::{DDRAGON_ITEM_TOOLTIPS_VERSION, DataDragonCache};
use super::augment_interpolate::has_raw_riot_augment_markup;
use crate::build_provider::analytics::aram::is_internal_augment_key;
use crate::models::AppLocale;
use std::collections::HashSet;
use std::sync::{OnceLock, RwLock};
use std::time::{Duration, Instant};

/// Interval to re-verify `/api/versions.json` during long-running tray sessions
/// so DataDragon caches expire automatically when a new Riot patch launches.
pub(super) const DDRAGON_PATCH_RECHECK_INTERVAL: Duration =
    Duration::from_secs(crate::storage::VERSIONS_DISK_TTL_SECS);
/// Minimum backoff between consecutive `/api/versions.json` probe attempts,
/// enforced even when `cached_mm != opgg_mm` or after a failed probe.
pub(super) const DDRAGON_PATCH_RECHECK_MIN_BACKOFF: Duration = Duration::from_secs(5 * 60);

#[derive(Default)]
struct DdragonPatchState {
    latest_known_version: Option<String>,
    last_version_check_at: Option<Instant>,
    last_attempt_at: Option<Instant>,
    bg_in_flight_locales: HashSet<AppLocale>,
}

#[derive(Debug, Default, Clone)]
pub(super) struct DdragonPatchSnapshot {
    pub(super) latest_known_version: Option<String>,
    pub(super) last_check_elapsed: Option<Duration>,
    pub(super) last_attempt_elapsed: Option<Duration>,
}

static DDRAGON_PATCH_STATE: OnceLock<RwLock<DdragonPatchState>> = OnceLock::new();

fn patch_state_store() -> &'static RwLock<DdragonPatchState> {
    DDRAGON_PATCH_STATE.get_or_init(|| RwLock::new(DdragonPatchState::default()))
}

pub(super) fn clear_patch_state() {
    if let Ok(mut guard) = patch_state_store().write() {
        guard.latest_known_version = None;
        guard.last_version_check_at = None;
        guard.last_attempt_at = None;
        guard.bg_in_flight_locales.clear();
    }
}

pub(super) fn patch_state_snapshot() -> DdragonPatchSnapshot {
    patch_state_store()
        .read()
        .ok()
        .map(|g| DdragonPatchSnapshot {
            latest_known_version: g.latest_known_version.clone(),
            last_check_elapsed: g.last_version_check_at.map(|ts| ts.elapsed()),
            last_attempt_elapsed: g.last_attempt_at.map(|ts| ts.elapsed()),
        })
        .unwrap_or_default()
}

pub(super) fn record_version_check_attempt() {
    if let Ok(mut guard) = patch_state_store().write() {
        guard.last_attempt_at = Some(Instant::now());
    }
}

pub(super) fn record_latest_known_version(version: &str) {
    let now = Instant::now();
    if let Ok(mut guard) = patch_state_store().write() {
        guard.latest_known_version = Some(version.to_string());
        guard.last_version_check_at = Some(now);
        guard.last_attempt_at = Some(now);
    }
}

/// RAII guard for `DdragonPatchState::bg_in_flight_locales` that guarantees the
/// claimed locale is released on normal completion, panic unwind, or task cancellation.
#[derive(Debug)]
pub(super) struct BgPatchCheckGuard {
    locale: AppLocale,
}

impl BgPatchCheckGuard {
    pub(super) fn try_claim(locale: AppLocale) -> Option<Self> {
        let claimed = patch_state_store()
            .write()
            .map(|mut g| g.bg_in_flight_locales.insert(locale))
            .unwrap_or(false);
        claimed.then_some(Self { locale })
    }
}

impl Drop for BgPatchCheckGuard {
    fn drop(&mut self) {
        let mut g = patch_state_store()
            .write()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        g.bg_in_flight_locales.remove(&self.locale);
    }
}

/// Returns `true` when `cached_version` matches `latest_known_version` (or when no live version is known yet).
pub(super) fn is_ddragon_version_current(
    cached_version: &str,
    latest_known_version: Option<&str>,
) -> bool {
    let Some(latest) = latest_known_version
        .map(str::trim)
        .filter(|v| !v.is_empty())
    else {
        return true;
    };
    cached_version.trim() == latest
}

/// Returns `true` when a background `/api/versions.json` verification should run:
/// - Never while `last_attempt_elapsed` (or `last_check_elapsed`) is below
///   `DDRAGON_PATCH_RECHECK_MIN_BACKOFF`, even on patch mismatch or after a failed probe.
/// - Once the minimum backoff has passed, immediately when the latest known OP.GG patch
///   (`major.minor`) differs from `cached_version`.
/// - Otherwise when no live check has succeeded yet or `DDRAGON_PATCH_RECHECK_INTERVAL` has elapsed.
pub(super) fn should_recheck_current_patch(
    cached_version: &str,
    last_check_elapsed: Option<Duration>,
    last_attempt_elapsed: Option<Duration>,
    latest_opgg_patch: Option<&str>,
) -> bool {
    let effective_attempt_elapsed = match (last_attempt_elapsed, last_check_elapsed) {
        (Some(attempt), Some(check)) => Some(attempt.min(check)),
        (Some(attempt), None) => Some(attempt),
        (None, Some(check)) => Some(check),
        (None, None) => None,
    };
    if effective_attempt_elapsed
        .is_some_and(|elapsed| elapsed < DDRAGON_PATCH_RECHECK_MIN_BACKOFF)
    {
        return false;
    }

    if let Some(opgg_patch) = latest_opgg_patch.map(str::trim).filter(|p| !p.is_empty())
        && let (Some(cached_mm), Some(opgg_mm)) = (
            derive_patch_major_minor(cached_version),
            derive_patch_major_minor(opgg_patch),
        )
        && cached_mm != opgg_mm
    {
        return true;
    }
    match last_check_elapsed {
        None => true,
        Some(elapsed) => elapsed >= DDRAGON_PATCH_RECHECK_INTERVAL,
    }
}

/// Returns `true` when cached item tooltips were parsed with an older parser revision.
pub(super) fn needs_item_tooltips_backfill(cache: &DataDragonCache) -> bool {
    !cache.items.is_empty() && cache.item_tooltips_version < DDRAGON_ITEM_TOOLTIPS_VERSION
}

/// Returns `true` when an existing cached DataDragon payload for the current patch
/// is missing Arena augments, tooltips (`items`/`spells`/runes/abilities), or catalog fields.
pub(super) fn needs_ddragon_backfill(cache: &DataDragonCache, is_official_cdn: bool) -> bool {
    let needs_arena = is_official_cdn
        && (cache.arena_augments.is_empty()
            || cache.arena_augments.values().any(|a| {
                is_internal_augment_key(&a.name) || has_raw_riot_augment_markup(&a.desc)
            })
            || !cache
                .arena_augments
                .values()
                .any(|a| a.ability_slot.is_some())
            || {
                let cls = snapshot_dynamic_item_classifications();
                !cls.is_empty() && cls.map30_items.is_empty()
            });

    let needs_tooltips = cache.items.is_empty()
        || needs_item_tooltips_backfill(cache)
        || cache.spells.is_empty()
        || (!cache.runes.is_empty() && !cache.runes.values().any(|r| !r.short_desc.is_empty()))
        || !cache.spells.values().any(|s| !s.description.is_empty())
        || (!cache.champions.is_empty() && cache.champion_abilities.is_empty());

    let needs_catalog = is_official_cdn
        && ((!cache.champions.is_empty() && cache.champion_profiles.is_empty())
            || (!cache.runes.is_empty() && cache.rune_trees.is_empty())
            || (!cache.items.is_empty()
                && cache.item_classifications.map11_items.is_empty()
                && cache.item_classifications.map12_items.is_empty()));

    needs_arena || needs_tooltips || needs_catalog
}
