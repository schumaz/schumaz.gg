pub mod augments;
mod cache;
pub mod html_extract;
pub mod mcp_augments;
pub mod meta_catalog;
mod parsers;
mod tooltip_clean;

pub use augments::*;
pub use cache::*;
pub use html_extract::*;
pub use mcp_augments::*;
pub use parsers::*;
pub use tooltip_clean::*;

use super::client::peek_latest_cached_opgg_version;
use super::cooldown::send_analytics_request;
use crate::build_provider::cache::build_provider_caches;
use crate::build_provider::models::DataDragonCache;
use crate::models::{AppLocale, AramChampionRank, AramMode};
use std::path::Path;
use std::time::Instant;

pub const OPGG_ARAM_REST_URL: &str = "https://lol-api-champion.op.gg/api/global/champions/aram";
pub const OPGG_ARAM_MAYHEM_WEB_URL: &str = "https://op.gg/lol/modes/aram-mayhem";
pub const OPGG_ARAM_MAYHEM_AUGMENTS_WEB_BASE: &str = "https://op.gg/pt/lol/modes/aram-mayhem";

/// Single switch controlling the isolated HTML extractor for ARAM Mayhem.
pub const ARAM_MAYHEM_HTML_FALLBACK_ENABLED: bool = true;

pub(crate) const BROWSER_USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";

#[derive(Debug, Clone, Copy)]
pub(crate) struct AramTierQuery<'a> {
    pub mode: AramMode,
    pub aram_rest_url: &'a str,
    pub mayhem_web_url: &'a str,
    pub locale: AppLocale,
    pub aram_dir: Option<&'a Path>,
    pub known_latest: Option<&'a str>,
    pub html_fallback_enabled: bool,
}

async fn fetch_aram_rest_champions(
    client: &reqwest::Client,
    aram_rest_url: &str,
    ddragon: &DataDragonCache,
    label: &str,
) -> Result<Vec<AramChampionRank>, String> {
    let res = send_analytics_request(aram_rest_url, client.get(aram_rest_url), label).await?;
    let parsed: parsers::RestAramChampionResponse = res
        .json()
        .await
        .map_err(|e| format!("Failed to parse ARAM tier list JSON: {}", e))?;
    let list = parsers::parse_classic_aram_champions_from_resp(parsed, ddragon);
    if list.is_empty() {
        return Err("ARAM REST tier list returned no champions".to_string());
    }
    Ok(list)
}

async fn fetch_mayhem_champions_html_fallback(
    client: &reqwest::Client,
    mayhem_web_url: &str,
    ddragon: &DataDragonCache,
) -> Result<Vec<AramChampionRank>, String> {
    let res = send_analytics_request(
        mayhem_web_url,
        client
            .get(mayhem_web_url)
            .header(reqwest::header::USER_AGENT, BROWSER_USER_AGENT),
        "ARAM Mayhem tier list (HTML fallback)",
    )
    .await?;
    let html = res
        .text()
        .await
        .map_err(|e| format!("Failed to read ARAM Mayhem HTML: {}", e))?;
    parsers::parse_aram_mayhem_champions_html(&html, ddragon)
}

fn persist_aram_tier_list_for_mode(
    list: &[AramChampionRank],
    mode: AramMode,
    query: &AramTierQuery<'_>,
    cache_key: String,
) {
    if list.is_empty() {
        return;
    }
    let patch = query.known_latest.unwrap_or("");
    let cache = &build_provider_caches().aram_tiers;
    if let Some(dir) = query.aram_dir {
        let path = cache::aram_tier_file_path(dir, mode, query.locale);
        let _ = cache.write_disk(&path, patch, &list.to_vec());
    }
    cache.insert_ram(cache_key, patch, list.to_vec());
}

fn try_get_ram_tier_list(
    key: &String,
    ram_ttl: std::time::Duration,
    known_latest: Option<&str>,
    ddragon: &DataDragonCache,
) -> Option<Vec<AramChampionRank>> {
    let entry = build_provider_caches().aram_tiers.get_ram(key, Some(ram_ttl))?;
    if !cache::is_aram_patch_compatible(&entry.patch, known_latest) {
        return None;
    }
    let mut list = entry.payload;
    cache::rehydrate_aram_names(&mut list, ddragon);
    Some(list)
}

fn try_get_ram_tier_list_for_query(
    query: &AramTierQuery<'_>,
    rest_key: &String,
    mayhem_key: &String,
    ram_ttl: std::time::Duration,
    ddragon: &DataDragonCache,
) -> Option<Vec<AramChampionRank>> {
    try_get_ram_tier_list(rest_key, ram_ttl, query.known_latest, ddragon).or_else(|| {
        (query.mode == AramMode::AramMayhem)
            .then(|| try_get_ram_tier_list(mayhem_key, ram_ttl, query.known_latest, ddragon))
            .flatten()
    })
}

fn probe_aram_disk_cache(
    query: &AramTierQuery<'_>,
    rest_key: &str,
    mayhem_key: &str,
    ddragon: &DataDragonCache,
) -> (Option<Vec<AramChampionRank>>, Option<Vec<AramChampionRank>>) {
    let Some(dir) = query.aram_dir else {
        return (None, None);
    };
    let cache = &build_provider_caches().aram_tiers;
    let now = crate::storage::now_unix_secs();
    let classic_ttl = cache::aram_disk_ttl_secs(AramMode::Aram);
    let mayhem_ttl = cache::aram_disk_ttl_secs(AramMode::AramMayhem);

    let rest_env = cache.read_disk(&cache::aram_tier_file_path(dir, AramMode::Aram, query.locale));
    if let Some(ref env) = rest_env
        && !env.payload.is_empty()
        && cache::is_aram_patch_compatible(&env.patch, query.known_latest)
    {
        if crate::storage::is_envelope_fresh(env.created_at_unix, classic_ttl, now) {
            return (Some(cache::promote_fresh_disk_tier_list(env, rest_key, classic_ttl, now, ddragon)), None);
        }
        if query.mode == AramMode::AramMayhem
            && crate::storage::is_envelope_fresh(env.created_at_unix, mayhem_ttl, now)
        {
            return (Some(cache::promote_fresh_disk_tier_list(env, mayhem_key, mayhem_ttl, now, ddragon)), None);
        }
    }

    let mayhem_env = (query.mode == AramMode::AramMayhem)
        .then(|| cache.read_disk(&cache::aram_tier_file_path(dir, AramMode::AramMayhem, query.locale)))
        .flatten();
    if let Some(ref env) = mayhem_env
        && !env.payload.is_empty()
        && crate::storage::is_envelope_fresh(env.created_at_unix, mayhem_ttl, now)
        && cache::is_aram_patch_compatible(&env.patch, query.known_latest)
    {
        return (Some(cache::promote_fresh_disk_tier_list(env, mayhem_key, mayhem_ttl, now, ddragon)), None);
    }

    let stale = match (rest_env, mayhem_env) {
        (Some(r), Some(m)) if !r.payload.is_empty() && !m.payload.is_empty() => {
            Some(if r.created_at_unix >= m.created_at_unix { r.payload } else { m.payload })
        }
        (Some(r), _) if !r.payload.is_empty() => Some(r.payload),
        (_, Some(m)) if !m.payload.is_empty() => Some(m.payload),
        _ => None,
    };
    (None, stale)
}

pub(crate) async fn fetch_aram_tier_list_internal(
    client: &reqwest::Client,
    query: &AramTierQuery<'_>,
    ddragon: &DataDragonCache,
) -> Result<Vec<AramChampionRank>, String> {
    let started = Instant::now();
    let kind = match query.mode {
        AramMode::Aram => "aram_tier_list",
        AramMode::AramMayhem => "aram_mayhem_tier_list",
    };
    let rest_key = cache::aram_rest_cache_key(query.locale, query.aram_rest_url);
    let mayhem_key = cache::aram_tier_cache_key(
        AramMode::AramMayhem, query.locale, query.aram_rest_url, query.mayhem_web_url,
    );
    let ram_ttl = cache::aram_ram_ttl(query.mode);
    let cache = &build_provider_caches().aram_tiers;

    if let Some(list) = try_get_ram_tier_list_for_query(query, &rest_key, &mayhem_key, ram_ttl, ddragon) {
        crate::logging::record_data_resolution(kind, "ram_hit", started.elapsed().as_millis(), "");
        return Ok(list);
    }

    let primary_label = match query.mode {
        AramMode::Aram => "ARAM tier list",
        AramMode::AramMayhem => "ARAM Mayhem champion list",
    };
    let rest_res = cache
        .coalesce(rest_key.clone(), || async {
            if let Some(list) =
                try_get_ram_tier_list_for_query(query, &rest_key, &mayhem_key, ram_ttl, ddragon)
            {
                crate::logging::record_data_resolution(kind, "ram_hit", started.elapsed().as_millis(), "");
                return Ok(list);
            }
            let (fresh_disk, stale_disk) = probe_aram_disk_cache(query, &rest_key, &mayhem_key, ddragon);
            if let Some(list) = fresh_disk {
                crate::logging::record_data_resolution(kind, "disk_hit", started.elapsed().as_millis(), "");
                return Ok(list);
            }
            match fetch_aram_rest_champions(client, query.aram_rest_url, ddragon, primary_label).await {
                Ok(list) => {
                    persist_aram_tier_list_for_mode(&list, AramMode::Aram, query, rest_key.clone());
                    crate::logging::record_data_resolution(kind, "network", started.elapsed().as_millis(), "source=rest");
                    Ok(list)
                }
                Err(primary_err) => {
                    if let Some(mut rescued) = stale_disk {
                        cache::rehydrate_aram_names(&mut rescued, ddragon);
                        crate::logging::record_data_resolution(kind, "stale_fallback", started.elapsed().as_millis(), "");
                        return Ok(rescued);
                    }
                    Err(primary_err)
                }
            }
        })
        .await;

    match rest_res {
        Ok(mut list) => {
            cache::rehydrate_aram_names(&mut list, ddragon);
            Ok(list)
        }
        Err(primary_err) => {
            if query.mode == AramMode::AramMayhem && query.html_fallback_enabled {
                let html_res = cache
                    .coalesce(mayhem_key.clone(), || async {
                        if let Some(list) = try_get_ram_tier_list(&mayhem_key, ram_ttl, query.known_latest, ddragon) {
                            return Ok(list);
                        }
                        let list = fetch_mayhem_champions_html_fallback(client, query.mayhem_web_url, ddragon).await?;
                        persist_aram_tier_list_for_mode(&list, AramMode::AramMayhem, query, mayhem_key.clone());
                        Ok(list)
                    })
                    .await;
                match html_res {
                    Ok(list) => {
                        crate::logging::record_data_resolution(kind, "network", started.elapsed().as_millis(), "source=html_fallback");
                        Ok(list)
                    }
                    Err(_) => Err(primary_err),
                }
            } else {
                Err(primary_err)
            }
        }
    }
}

pub async fn fetch_aram_tier_list_with_urls_and_dir(
    client: &reqwest::Client,
    mode: AramMode,
    ddragon: &DataDragonCache,
    aram_rest_url: &str,
    mayhem_web_url: &str,
    locale: AppLocale,
    aram_dir: Option<&Path>,
) -> Result<Vec<AramChampionRank>, String> {
    let known_latest = peek_latest_cached_opgg_version("global");
    fetch_aram_tier_list_internal(
        client,
        &AramTierQuery {
            mode,
            aram_rest_url,
            mayhem_web_url,
            locale,
            aram_dir,
            known_latest: known_latest.as_deref(),
            html_fallback_enabled: ARAM_MAYHEM_HTML_FALLBACK_ENABLED,
        },
        ddragon,
    )
    .await
}

pub async fn fetch_aram_tier_list_with_urls(
    client: &reqwest::Client,
    mode: AramMode,
    ddragon: &DataDragonCache,
    aram_rest_url: &str,
    mayhem_web_url: &str,
) -> Result<Vec<AramChampionRank>, String> {
    let locale = crate::storage::get_active_locale();
    let dir = if aram_rest_url == OPGG_ARAM_REST_URL && mayhem_web_url == OPGG_ARAM_MAYHEM_WEB_URL {
        crate::storage::global_paths().map(|p| p.opgg_aram_dir.as_path())
    } else {
        None
    };
    fetch_aram_tier_list_with_urls_and_dir(
        client,
        mode,
        ddragon,
        aram_rest_url,
        mayhem_web_url,
        locale,
        dir,
    )
    .await
}

pub async fn fetch_aram_tier_list(
    client: &reqwest::Client,
    mode: AramMode,
    ddragon: &DataDragonCache,
) -> Result<Vec<AramChampionRank>, String> {
    fetch_aram_tier_list_with_urls(
        client,
        mode,
        ddragon,
        OPGG_ARAM_REST_URL,
        OPGG_ARAM_MAYHEM_WEB_URL,
    )
    .await
}

#[cfg(test)]
#[path = "aram/tests.rs"]
mod tests;

#[cfg(test)]
#[path = "aram/cache_tests.rs"]
mod cache_tests;

#[cfg(test)]
#[path = "aram/fallback_tests.rs"]
mod fallback_tests;
