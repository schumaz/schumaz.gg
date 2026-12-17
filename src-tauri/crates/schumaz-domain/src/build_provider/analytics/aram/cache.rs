use super::super::client::peek_latest_cached_opgg_version;
use super::html_extract::{
    clean_augment_description, has_unresolved_augment_placeholder, is_internal_augment_key,
    sanitize_augment_placeholders,
};
use super::augments::AramAugmentsQuery;
use super::{OPGG_ARAM_MAYHEM_WEB_URL, OPGG_ARAM_REST_URL};
use crate::build_provider::cache::build_provider_caches;
use crate::build_provider::ddragon::{has_raw_riot_augment_markup, strip_riot_inline_markup};
use crate::build_provider::models::DataDragonCache;
use crate::models::{AppLocale, AramAugmentEntry, AramChampionRank, AramMode};
use std::path::{Path, PathBuf};
use std::time::Duration;

pub const ARAM_CACHE_TTL: Duration = Duration::from_secs(900);
/// Extended RAM TTL (60 min) for ARAM Mayhem tier list and augments (still invalidated on patch change).
pub const ARAM_MAYHEM_CACHE_TTL: Duration = Duration::from_secs(60 * 60);

pub(crate) fn aram_rest_cache_key(locale: AppLocale, aram_rest_url: &str) -> String {
    format!("aram_rest:{}:{}", locale.as_str(), aram_rest_url)
}

pub(crate) fn aram_tier_cache_key(
    mode: AramMode,
    locale: AppLocale,
    aram_rest_url: &str,
    mayhem_web_url: &str,
) -> String {
    match mode {
        AramMode::Aram => aram_rest_cache_key(locale, aram_rest_url),
        AramMode::AramMayhem => format!(
            "mayhem:{}:{}:{}",
            locale.as_str(),
            aram_rest_url,
            mayhem_web_url
        ),
    }
}

pub(crate) fn insert_ram_from_fresh_disk(
    cache_key: String,
    patch: String,
    payload: Vec<AramChampionRank>,
    created_at_unix: u64,
    disk_ttl_secs: u64,
    now_unix: u64,
) {
    let remaining_secs =
        crate::storage::envelope_remaining_secs(created_at_unix, disk_ttl_secs, now_unix);
    let max_ttl = Some(Duration::from_secs(remaining_secs.max(1)));
    build_provider_caches()
        .aram_tiers
        .insert_ram_with_ttl(cache_key, patch, payload, max_ttl);
}

pub(crate) fn promote_fresh_disk_tier_list(
    env: &crate::storage::CacheEnvelope<Vec<AramChampionRank>>,
    target_key: &str,
    ttl_secs: u64,
    now: u64,
    ddragon: &DataDragonCache,
) -> Vec<AramChampionRank> {
    let mut list = env.payload.clone();
    rehydrate_aram_names(&mut list, ddragon);
    insert_ram_from_fresh_disk(
        target_key.to_string(),
        env.patch.clone(),
        list.clone(),
        env.created_at_unix,
        ttl_secs,
        now,
    );
    list
}

pub(crate) fn aram_augments_cache_key(
    locale: AppLocale,
    mcp_endpoint: &str,
    web_base: &str,
    normalized_champ: &str,
) -> String {
    format!(
        "{}:{}:{}:{}",
        locale.as_str(),
        mcp_endpoint,
        web_base,
        normalized_champ
    )
}

pub(crate) async fn persist_aram_augments(
    augments: &[AramAugmentEntry],
    query: &AramAugmentsQuery<'_>,
    normalized: &str,
    cache_key: String,
    allow_disk_persist: bool,
) {
    if augments.is_empty() {
        return;
    }
    let has_top_tiers = has_top_tier_augments(augments);
    let patch = query.known_latest.unwrap_or("");
    let cache = &build_provider_caches().aram_augments;
    if allow_disk_persist
        && has_top_tiers
        && let Some(dir) = query.aram_dir
    {
        let path = aram_augments_file_path(dir, query.locale, normalized);
        let _ = cache.write_disk_async(&path, patch, &augments.to_vec()).await;
    }
    if allow_disk_persist && (!query.html_fallback_enabled || has_top_tiers) {
        cache.insert_ram(cache_key, patch, augments.to_vec());
    }
}

pub(crate) fn aram_ram_ttl(mode: AramMode) -> Duration {
    match mode {
        AramMode::Aram => ARAM_CACHE_TTL,
        AramMode::AramMayhem => ARAM_MAYHEM_CACHE_TTL,
    }
}

pub(crate) fn aram_disk_ttl_secs(mode: AramMode) -> u64 {
    match mode {
        AramMode::Aram => crate::storage::OPGG_CACHE_TTL_SECS,
        AramMode::AramMayhem => crate::storage::ARAM_MAYHEM_DISK_TTL_SECS,
    }
}

/// Returns `true` when `cached_patch` is still valid against `known_latest`
/// (invalidating on patch change or unversioned `patch == ""` caches once `known_latest` exists).
pub(crate) fn is_aram_patch_compatible(cached_patch: &str, known_latest: Option<&str>) -> bool {
    match known_latest.map(str::trim).filter(|s| !s.is_empty()) {
        Some(latest) => cached_patch == latest,
        None => true,
    }
}

pub fn aram_tier_file_path(dir: &Path, mode: AramMode, locale: AppLocale) -> PathBuf {
    let mode_key = match mode {
        AramMode::Aram => "aram",
        AramMode::AramMayhem => "aram_mayhem",
    };
    dir.join(format!("tier_{}_{}.lz4", mode_key, locale.as_str()))
}

pub fn aram_augments_file_path(dir: &Path, locale: AppLocale, champ_key: &str) -> PathBuf {
    let clean = crate::storage::sanitize_key_component(champ_key);
    dir.join(format!("augments_{}_{}.lz4", locale.as_str(), clean))
}

pub(crate) fn rehydrate_aram_names(list: &mut [AramChampionRank], ddragon: &DataDragonCache) {
    for entry in list {
        if let Some(meta) = ddragon.champions.get(&entry.id) {
            if !meta.display_name.is_empty() {
                entry.name = meta.display_name.clone();
            }
            entry.icon_url = meta.icon_url.clone();
        } else {
            entry.icon_url.clear();
        }
    }
}

pub(crate) fn has_any_augment_description(list: &[AramAugmentEntry]) -> bool {
    list.iter().any(|entry| !entry.desc.trim().is_empty())
}

/// Returns `true` when ARAM Mayhem augments include at least one S/A/B tier entry (`tier < 3`).
pub(crate) fn has_top_tier_augments(list: &[AramAugmentEntry]) -> bool {
    list.iter().any(|entry| entry.tier < 3)
}

/// Returns `true` when cached ARAM augments have populated, clean descriptions.
pub(crate) fn has_valid_augment_descriptions(list: &[AramAugmentEntry]) -> bool {
    has_any_augment_description(list)
        && !list.iter().any(|entry| {
            has_unresolved_augment_placeholder(&entry.desc)
                || has_raw_riot_augment_markup(&entry.desc)
                || is_internal_augment_key(&entry.name)
        })
}

/// Returns `true` when cached ARAM augments are non-empty, clean, and include S/A/B tiers
/// whenever HTML RSC primary is enabled (`html_fallback_enabled == true`).
pub(crate) fn is_valid_cached_augments(
    list: &[AramAugmentEntry],
    html_fallback_enabled: bool,
) -> bool {
    !list.is_empty()
        && has_valid_augment_descriptions(list)
        && (!html_fallback_enabled || has_top_tier_augments(list))
}

/// Best-effort sanitization for offline `stale_fallback` entries.
pub(crate) fn sanitize_stale_augment_entries(list: &mut Vec<AramAugmentEntry>, locale: AppLocale) {
    list.retain_mut(|entry| {
        if is_internal_augment_key(&entry.name) {
            return false;
        }
        if has_raw_riot_augment_markup(&entry.desc) {
            let localized = strip_riot_inline_markup(&entry.desc, Some(locale));
            entry.desc = clean_augment_description(&localized);
        }
        if has_unresolved_augment_placeholder(&entry.desc) {
            entry.desc = sanitize_augment_placeholders(&entry.desc, locale);
        }
        true
    });
}

pub(crate) fn rehydrate_aram_augments(list: &mut Vec<AramAugmentEntry>, ddragon: &DataDragonCache) {
    if ddragon.arena_augments.is_empty() {
        list.retain_mut(|entry| {
            if is_internal_augment_key(&entry.name) {
                return false;
            }
            if has_raw_riot_augment_markup(&entry.desc) {
                entry.desc = clean_augment_description(&entry.desc);
            }
            let trimmed = entry.icon_url.trim();
            let is_official = trimmed.starts_with("https://raw.communitydragon.org/")
                || trimmed.starts_with("https://ddragon.leagueoflegends.com/");
            if !is_official {
                entry.icon_url.clear();
            }
            true
        });
        return;
    }

    list.retain_mut(|entry| {
        let Some(meta) = ddragon.arena_augments.get(&entry.id) else {
            return false;
        };
        let meta_name = meta.name.trim();
        if !meta_name.is_empty() && !is_internal_augment_key(meta_name) {
            entry.name = meta_name.to_string();
        } else {
            let existing_name = entry.name.trim();
            if existing_name.is_empty() || is_internal_augment_key(existing_name) {
                return false;
            }
            entry.name = existing_name.to_string();
        }
        if entry.desc.trim().is_empty() && !meta.desc.trim().is_empty() {
            entry.desc = if has_raw_riot_augment_markup(&meta.desc) {
                clean_augment_description(&meta.desc)
            } else {
                meta.desc.clone()
            };
        } else if has_raw_riot_augment_markup(&entry.desc) {
            entry.desc = clean_augment_description(&entry.desc);
        }
        entry.icon_url = meta.icon_url.clone();
        entry.rarity = (meta.rarity > 0).then_some(meta.rarity);
        true
    });
}

/// Pre-warms valid (< 48h Classic / < 72h Mayhem, current patch) ARAM tier lists from `.lz4` disk into RAM on startup.
pub fn prewarm_aram_tier_lists_from_dir(
    dir: &Path,
    locale: AppLocale,
    ddragon: &DataDragonCache,
) -> usize {
    let now = crate::storage::now_unix_secs();
    let known_latest = peek_latest_cached_opgg_version("global");
    prewarm_aram_tier_lists_from_dir_at(dir, locale, ddragon, now, known_latest.as_deref())
}

pub(crate) fn prewarm_aram_tier_lists_from_dir_at(
    dir: &Path,
    locale: AppLocale,
    ddragon: &DataDragonCache,
    now_unix: u64,
    known_latest: Option<&str>,
) -> usize {
    let mut warmed = 0;
    let cache = &build_provider_caches().aram_tiers;
    let rest_key = aram_rest_cache_key(locale, OPGG_ARAM_REST_URL);
    let mayhem_key = aram_tier_cache_key(
        AramMode::AramMayhem,
        locale,
        OPGG_ARAM_REST_URL,
        OPGG_ARAM_MAYHEM_WEB_URL,
    );
    let classic_ttl = aram_disk_ttl_secs(AramMode::Aram);
    let mayhem_ttl = aram_disk_ttl_secs(AramMode::AramMayhem);
    let mut mayhem_warmed = false;

    let rest_path = aram_tier_file_path(dir, AramMode::Aram, locale);
    if let Some(mut env) = cache.read_disk(&rest_path)
        && !env.payload.is_empty()
        && is_aram_patch_compatible(&env.patch, known_latest)
    {
        if crate::storage::is_envelope_fresh(env.created_at_unix, classic_ttl, now_unix) {
            rehydrate_aram_names(&mut env.payload, ddragon);
            insert_ram_from_fresh_disk(
                rest_key,
                env.patch,
                env.payload,
                env.created_at_unix,
                classic_ttl,
                now_unix,
            );
            warmed += 1;
            mayhem_warmed = true;
        } else if crate::storage::is_envelope_fresh(env.created_at_unix, mayhem_ttl, now_unix) {
            rehydrate_aram_names(&mut env.payload, ddragon);
            insert_ram_from_fresh_disk(
                mayhem_key.clone(),
                env.patch,
                env.payload,
                env.created_at_unix,
                mayhem_ttl,
                now_unix,
            );
            warmed += 1;
            mayhem_warmed = true;
        }
    }

    if !mayhem_warmed {
        let mayhem_path = aram_tier_file_path(dir, AramMode::AramMayhem, locale);
        if let Some(mut env) = cache.read_disk(&mayhem_path)
            && !env.payload.is_empty()
            && crate::storage::is_envelope_fresh(env.created_at_unix, mayhem_ttl, now_unix)
            && is_aram_patch_compatible(&env.patch, known_latest)
        {
            rehydrate_aram_names(&mut env.payload, ddragon);
            insert_ram_from_fresh_disk(
                mayhem_key,
                env.patch,
                env.payload,
                env.created_at_unix,
                mayhem_ttl,
                now_unix,
            );
            warmed += 1;
        }
    }

    warmed
}

pub fn aram_mayhem_augments_web_base(locale: AppLocale) -> &'static str {
    locale.opgg_aram_mayhem_augments_base()
}
