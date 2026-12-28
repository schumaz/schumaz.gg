use super::super::client::{OPGG_MCP_ENDPOINT, peek_latest_cached_opgg_version_async};
use super::super::cooldown::send_analytics_request;
use super::cache::{
    ARAM_MAYHEM_CACHE_TTL, aram_augments_cache_key, aram_augments_file_path,
    aram_mayhem_augments_web_base, has_top_tier_augments, has_valid_augment_descriptions,
    is_aram_patch_compatible, is_valid_cached_augments, persist_aram_augments,
    rehydrate_aram_augments, sanitize_stale_augment_entries,
};
use super::html_extract::normalize_opgg_champion_key;
use super::mcp_augments::{
    fetch_opgg_mcp_aram_augments, parse_aram_mayhem_augments_mcp_with_meta,
    resolve_champion_id_for_aram,
};
use super::meta_catalog::{
    MayhemAugmentMetaMap, OPGG_ARAM_AUGMENTS_META_BASE, apply_meta_catalog_to_cached_augments,
    fetch_mayhem_augment_meta_best_effort,
};
use super::parsers::parse_aram_mayhem_augments_html_with_meta;
use super::{ARAM_MAYHEM_HTML_FALLBACK_ENABLED, BROWSER_USER_AGENT};
use crate::build_provider::cache::{CachedAramAugments, build_provider_caches};
use crate::build_provider::models::DataDragonCache;
use crate::models::{AppLocale, AramAugmentEntry};
use std::path::Path;
use std::time::Instant;

#[derive(Debug, Clone, Copy)]
pub(crate) struct AramAugmentsQuery<'a> {
    pub champion_key: &'a str,
    pub mcp_endpoint: &'a str,
    pub web_base: &'a str,
    pub meta_base: Option<&'a str>,
    pub locale: AppLocale,
    pub aram_dir: Option<&'a Path>,
    pub known_latest: Option<&'a str>,
    pub html_fallback_enabled: bool,
}

/// Resolves the canonical OP.GG champion URL slug via DataDragon `key_name`
/// (e.g. `"Wukong"` or `"62"` -> `"monkeyking"`), falling back to the normalized input key.
pub(crate) fn resolve_canonical_champion_slug(
    champion_key: &str,
    ddragon: &DataDragonCache,
) -> String {
    let fallback = normalize_opgg_champion_key(champion_key);
    if fallback.is_empty() {
        return fallback;
    }
    if let Some(champ_id) = resolve_champion_id_for_aram(champion_key, ddragon)
        && let Some(meta) = ddragon.champions.get(&champ_id)
    {
        let canonical = normalize_opgg_champion_key(&meta.key_name);
        if !canonical.is_empty() {
            return canonical;
        }
    }
    fallback
}

async fn fetch_mayhem_augments_html(
    client: &reqwest::Client, web_base: &str, normalized_champ: &str,
    locale: AppLocale, ddragon: &DataDragonCache, meta_catalog: Option<&MayhemAugmentMetaMap>,
) -> Result<Vec<AramAugmentEntry>, String> {
    let url = format!("{}/{}/augments", web_base.trim_end_matches('/'), normalized_champ);
    let res = send_analytics_request(
        &url,
        client.get(&url).header(reqwest::header::USER_AGENT, BROWSER_USER_AGENT),
        "ARAM Mayhem augments (HTML)",
    )
    .await?;
    let html = res.text().await.map_err(|e| format!("Failed to read ARAM Mayhem augments HTML: {e}"))?;
    let augments = parse_aram_mayhem_augments_html_with_meta(&html, ddragon, locale, meta_catalog)?;
    if augments.is_empty() {
        return Err("ARAM Mayhem augments HTML had no catalogued entries in DataDragon".to_string());
    }
    Ok(augments)
}

async fn fetch_mayhem_augments_mcp(
    client: &reqwest::Client, query: &AramAugmentsQuery<'_>, normalized: &str,
    ddragon: &DataDragonCache, meta_catalog: Option<&MayhemAugmentMetaMap>,
) -> Result<Vec<AramAugmentEntry>, String> {
    let champion_id = resolve_champion_id_for_aram(query.champion_key, ddragon)
        .or_else(|| resolve_champion_id_for_aram(normalized, ddragon))
        .ok_or_else(|| format!("Champion ID not found in DataDragon cache for key: {}", query.champion_key))?;
    let json_body = fetch_opgg_mcp_aram_augments(client, query.mcp_endpoint, champion_id, query.locale).await?;
    parse_aram_mayhem_augments_mcp_with_meta(&json_body, ddragon, query.locale, meta_catalog)
}

fn rehydrate_and_heal_cached(
    list: &mut Vec<AramAugmentEntry>, ddragon: &DataDragonCache,
    meta_catalog: Option<&MayhemAugmentMetaMap>, locale: AppLocale,
) -> bool {
    rehydrate_aram_augments(list, ddragon);
    meta_catalog.is_some_and(|meta| apply_meta_catalog_to_cached_augments(list, ddragon, meta, locale))
}

fn stamp_augments(
    entries: Vec<AramAugmentEntry>, ddragon: &DataDragonCache, query: &AramAugmentsQuery<'_>, meta_healed: bool,
) -> CachedAramAugments {
    let valid = is_valid_cached_augments(&entries, query.html_fallback_enabled);
    let top_tiers = has_top_tier_augments(&entries);
    CachedAramAugments::from_validated(entries, ddragon, query.locale, meta_healed, valid, top_tiers)
}

fn try_get_hot_ram_augments(
    cache_key: &String, query: &AramAugmentsQuery<'_>, ddragon: &DataDragonCache,
) -> Option<CachedAramAugments> {
    let needs_meta = query.meta_base.map(str::trim).is_some_and(|s| !s.is_empty());
    build_provider_caches().aram_augments.get_ram_with(cache_key, Some(ARAM_MAYHEM_CACHE_TTL), |entry| {
        (is_aram_patch_compatible(&entry.patch, query.known_latest)
            && entry.payload.is_hot_for(ddragon, query.locale, needs_meta, query.html_fallback_enabled))
        .then(|| entry.payload.clone())
    })
}

async fn try_rehydrate_ram_augments(
    cache_key: &String, normalized: &str, query: &AramAugmentsQuery<'_>,
    ddragon: &DataDragonCache, meta_ref: Option<&MayhemAugmentMetaMap>, persist_healed_disk: bool,
) -> Option<CachedAramAugments> {
    let cache = &build_provider_caches().aram_augments;
    let entry = cache.get_ram(cache_key, Some(ARAM_MAYHEM_CACHE_TTL))?;
    if !is_aram_patch_compatible(&entry.patch, query.known_latest) {
        return None;
    }
    let mut list = entry.payload.entries;
    let healed = rehydrate_and_heal_cached(&mut list, ddragon, meta_ref, query.locale);
    if !is_valid_cached_augments(&list, query.html_fallback_enabled) {
        return None;
    }
    let stamped = stamp_augments(list, ddragon, query, meta_ref.is_some());
    cache.insert_ram_at(cache_key.clone(), entry.cached_at, entry.patch.clone(), stamped.clone());
    if persist_healed_disk && healed && has_top_tier_augments(&stamped.entries)
        && let Some(dir) = query.aram_dir
    {
        let path = aram_augments_file_path(dir, query.locale, normalized);
        let _ = crate::storage::write_lz4_envelope_async(&path, &entry.patch, stamped.entries.clone()).await;
    }
    Some(stamped)
}

pub(crate) async fn fetch_aram_mayhem_augments_internal(
    client: &reqwest::Client,
    query: &AramAugmentsQuery<'_>,
    ddragon: &DataDragonCache,
) -> Result<Vec<AramAugmentEntry>, String> {
    let started = Instant::now();
    let record = |source: &str, detail: &str| {
        crate::logging::record_data_resolution("aram_augments", source, started.elapsed().as_millis(), detail);
    };
    let normalized = resolve_canonical_champion_slug(query.champion_key, ddragon);
    if normalized.is_empty() {
        return Err("Champion key cannot be empty".to_string());
    }

    let cache_key = aram_augments_cache_key(query.locale, query.mcp_endpoint, query.web_base, &normalized);
    let cache = &build_provider_caches().aram_augments;

    // RAM-first hot path: skip meta_catalog lookup and rehydration when already stamped for (ddragon, locale).
    if let Some(hot) = try_get_hot_ram_augments(&cache_key, query, ddragon) {
        record("ram_hit", "");
        return Ok(hot.entries);
    }

    let meta_catalog = fetch_mayhem_augment_meta_best_effort(
        client, query.meta_base, query.locale, query.aram_dir, query.known_latest,
    )
    .await;
    let meta_ref = meta_catalog.as_deref();

    if let Some(rehydrated) =
        try_rehydrate_ram_augments(&cache_key, &normalized, query, ddragon, meta_ref, true).await
    {
        record("ram_hit", "");
        return Ok(rehydrated.entries);
    }

    cache
        .coalesce(cache_key.clone(), || async {
            if let Some(hot) = try_get_hot_ram_augments(&cache_key, query, ddragon) {
                return Ok(hot);
            }
            if let Some(rehydrated) =
                try_rehydrate_ram_augments(&cache_key, &normalized, query, ddragon, meta_ref, false).await
            {
                return Ok(rehydrated);
            }

            let disk_env = match query.aram_dir {
                Some(dir) => {
                    crate::storage::read_lz4_envelope_async::<Vec<AramAugmentEntry>>(
                        &aram_augments_file_path(dir, query.locale, &normalized),
                    )
                    .await
                }
                None => None,
            };

            if let Some(ref env) = disk_env
                && !env.payload.is_empty()
                && crate::storage::is_envelope_fresh(
                    env.created_at_unix,
                    crate::storage::ARAM_MAYHEM_DISK_TTL_SECS,
                    crate::storage::now_unix_secs(),
                )
                && is_aram_patch_compatible(&env.patch, query.known_latest)
            {
                let mut list = env.payload.clone();
                let healed = rehydrate_and_heal_cached(&mut list, ddragon, meta_ref, query.locale);
                if is_valid_cached_augments(&list, query.html_fallback_enabled) {
                    let stamped = stamp_augments(list, ddragon, query, meta_ref.is_some());
                    cache.insert_ram(cache_key.clone(), env.patch.clone(), stamped.clone());
                    if healed
                        && has_top_tier_augments(&stamped.entries)
                        && let Some(dir) = query.aram_dir
                    {
                        let path = aram_augments_file_path(dir, query.locale, &normalized);
                        let _ = crate::storage::write_lz4_envelope_async(&path, &env.patch, stamped.entries.clone()).await;
                    }
                    record("disk_hit", "");
                    return Ok(stamped);
                }
            }

            let primary_res = if query.html_fallback_enabled {
                fetch_mayhem_augments_html(client, query.web_base, &normalized, query.locale, ddragon, meta_ref)
                    .await
                    .map(|list| (list, "source=html", true))
            } else {
                fetch_mayhem_augments_mcp(client, query, &normalized, ddragon, meta_ref)
                    .await
                    .map(|list| (list, "source=mcp", true))
            };

            let (augments, source_detail, allow_disk_persist) = match primary_res {
                Ok(ok) => ok,
                Err(primary_err) => {
                    let stale_candidate = disk_env.and_then(|env| {
                        if env.payload.is_empty() {
                            return None;
                        }
                        let mut rescued = env.payload;
                        rehydrate_and_heal_cached(&mut rescued, ddragon, meta_ref, query.locale);
                        (!rescued.is_empty()).then_some(rescued)
                    });

                    if let Some(ref clean_stale) = stale_candidate
                        && has_valid_augment_descriptions(clean_stale)
                    {
                        record("stale_fallback", "");
                        return Ok(CachedAramAugments::unhydrated(clean_stale.clone()));
                    }

                    if query.html_fallback_enabled
                        && let Ok(mcp_list) = fetch_mayhem_augments_mcp(client, query, &normalized, ddragon, meta_ref).await
                        && !mcp_list.is_empty()
                    {
                        (mcp_list, "source=mcp_fallback", false)
                    } else if let Some(mut dirty_stale) = stale_candidate {
                        sanitize_stale_augment_entries(&mut dirty_stale, query.locale);
                        if !dirty_stale.is_empty() {
                            record("stale_fallback", "");
                            return Ok(CachedAramAugments::unhydrated(dirty_stale));
                        }
                        return Err(primary_err);
                    } else {
                        return Err(primary_err);
                    }
                }
            };

            let stamped = stamp_augments(augments, ddragon, query, meta_ref.is_some());
            persist_aram_augments(&stamped, query, &normalized, cache_key.clone(), allow_disk_persist).await;
            record("network", source_detail);
            Ok(stamped)
        })
        .await
        .map(|cached| cached.entries)
}

pub async fn fetch_aram_mayhem_augments_with_endpoints_locale_and_dir(
    client: &reqwest::Client, champion_key: &str, mcp_endpoint: &str, web_base: &str,
    locale: AppLocale, ddragon: &DataDragonCache, aram_dir: Option<&Path>,
) -> Result<Vec<AramAugmentEntry>, String> {
    let known_latest = peek_latest_cached_opgg_version_async("global").await;
    let meta_base = (web_base == aram_mayhem_augments_web_base(locale)).then_some(OPGG_ARAM_AUGMENTS_META_BASE);
    let query = AramAugmentsQuery {
        champion_key, mcp_endpoint, web_base, meta_base, locale, aram_dir,
        known_latest: known_latest.as_deref(),
        html_fallback_enabled: ARAM_MAYHEM_HTML_FALLBACK_ENABLED,
    };
    fetch_aram_mayhem_augments_internal(client, &query, ddragon).await
}

pub async fn fetch_aram_mayhem_augments_with_base_locale_and_dir(
    client: &reqwest::Client, champion_key: &str, web_base: &str,
    locale: AppLocale, ddragon: &DataDragonCache, aram_dir: Option<&Path>,
) -> Result<Vec<AramAugmentEntry>, String> {
    fetch_aram_mayhem_augments_with_endpoints_locale_and_dir(
        client, champion_key, OPGG_MCP_ENDPOINT, web_base, locale, ddragon, aram_dir,
    )
    .await
}

pub async fn fetch_aram_mayhem_augments_with_base_and_locale(
    client: &reqwest::Client, champion_key: &str, web_base: &str,
    locale: AppLocale, ddragon: &DataDragonCache,
) -> Result<Vec<AramAugmentEntry>, String> {
    let dir = (web_base == aram_mayhem_augments_web_base(locale))
        .then(|| crate::storage::global_paths().map(|p| p.opgg_aram_dir.as_path()))
        .flatten();
    fetch_aram_mayhem_augments_with_base_locale_and_dir(client, champion_key, web_base, locale, ddragon, dir).await
}

pub async fn fetch_aram_mayhem_augments_with_base(
    client: &reqwest::Client, champion_key: &str, web_base: &str, ddragon: &DataDragonCache,
) -> Result<Vec<AramAugmentEntry>, String> {
    let locale = crate::storage::get_active_locale();
    fetch_aram_mayhem_augments_with_base_and_locale(client, champion_key, web_base, locale, ddragon).await
}

pub async fn fetch_aram_mayhem_augments_for_locale(
    client: &reqwest::Client, champion_key: &str, locale: AppLocale, ddragon: &DataDragonCache,
) -> Result<Vec<AramAugmentEntry>, String> {
    let web_base = aram_mayhem_augments_web_base(locale);
    fetch_aram_mayhem_augments_with_base_and_locale(client, champion_key, web_base, locale, ddragon).await
}

pub async fn fetch_aram_mayhem_augments(
    client: &reqwest::Client, champion_key: &str, ddragon: &DataDragonCache,
) -> Result<Vec<AramAugmentEntry>, String> {
    let locale = crate::storage::get_active_locale();
    fetch_aram_mayhem_augments_for_locale(client, champion_key, locale, ddragon).await
}
