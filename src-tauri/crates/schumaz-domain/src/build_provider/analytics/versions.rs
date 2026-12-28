use super::client::OPGG_REST_API_BASE;
use super::cooldown::send_analytics_request;
use crate::build_provider::cache::{STALE_FALLBACK_RAM_TTL, build_provider_caches};
use crate::storage::{DiskCacheHit, TieredCache, TieredDiskLookup, TieredFetchOutcome};
use serde::Deserialize;
use std::path::{Path, PathBuf};
use std::time::Duration;

const VERSIONS_CACHE_TTL: Duration = Duration::from_secs(600);

#[derive(Debug, Deserialize)]
struct VersionsResponse {
    #[serde(default)]
    data: Vec<String>,
}

pub fn opgg_versions_file_path(dir: &Path, region: &str) -> PathBuf {
    let reg = crate::storage::sanitize_key_component(region);
    dir.join(format!("versions_{reg}.lz4"))
}

/// Derives a canonical `major.minor` patch string from a DataDragon version (e.g. `"16.24.1"` -> `Some("16.24")`).
pub(crate) fn derive_patch_major_minor(ddragon_version: &str) -> Option<String> {
    let mut parts = ddragon_version.trim().split('.');
    let major = parts.next()?.trim();
    let minor = parts.next()?.trim();
    if major.parse::<u32>().is_ok() && minor.parse::<u32>().is_ok() {
        Some(format!("{major}.{minor}"))
    } else {
        None
    }
}

fn emergency_versions_from_ddragon(ddragon_version: Option<&str>) -> Vec<String> {
    ddragon_version
        .and_then(derive_patch_major_minor)
        .map(|patch| vec![patch])
        .unwrap_or_default()
}

fn peek_latest_cached_opgg_version_ram_in(
    cache: &TieredCache<String, Vec<String>>,
    rest_base: &str,
    region: &str,
    ram_ttl: Duration,
) -> Option<String> {
    let cache_key = format!("{}:{}", rest_base, region);
    cache.get_ram_with(&cache_key, Some(ram_ttl), |entry| {
        entry.payload.first().cloned()
    })
}

fn peek_latest_cached_opgg_version_in(
    cache: &TieredCache<String, Vec<String>>,
    rest_base: &str,
    region: &str,
    versions_dir: Option<&Path>,
    ram_ttl: Duration,
    now_unix: u64,
) -> Option<String> {
    if let Some(first) = peek_latest_cached_opgg_version_ram_in(cache, rest_base, region, ram_ttl) {
        return Some(first);
    }
    if let Some(dir) = versions_dir {
        let path = opgg_versions_file_path(dir, region);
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
                    let cache_key = format!("{}:{}", rest_base, region);
                    cache.promote_ram_with_ttl(
                        cache_key,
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

/// Non-blocking, zero-I/O peek at the latest known OP.GG patch for `region` from L1 RAM only.
///
/// Intended for async fast paths (such as DataDragon cache lookups) where synchronous `.lz4`
/// disk reads on Tokio worker threads must be avoided.
pub fn peek_latest_cached_opgg_version_ram(region: &str) -> Option<String> {
    peek_latest_cached_opgg_version_ram_in(
        &build_provider_caches().opgg_versions,
        OPGG_REST_API_BASE,
        region,
        VERSIONS_CACHE_TTL,
    )
}

/// Non-blocking peek at the latest known OP.GG patch for `region` from fresh RAM or disk `.lz4`,
/// promoting fresh disk hits back into RAM capped to the remaining disk TTL.
pub fn peek_latest_cached_opgg_version(region: &str) -> Option<String> {
    let dir = crate::storage::global_paths().map(|p| p.opgg_versions_dir.as_path());
    peek_latest_cached_opgg_version_in(
        &build_provider_caches().opgg_versions,
        OPGG_REST_API_BASE,
        region,
        dir,
        VERSIONS_CACHE_TTL,
        crate::storage::now_unix_secs(),
    )
}

/// Async counterpart to [`peek_latest_cached_opgg_version`]: serves warm L1 RAM hits inline
/// and offloads `.lz4` disk reads + RAM promotion to Tokio's blocking pool on RAM miss.
pub async fn peek_latest_cached_opgg_version_async(region: &str) -> Option<String> {
    if let Some(first) = peek_latest_cached_opgg_version_ram(region) {
        return Some(first);
    }
    let reg = region.to_string();
    tokio::task::spawn_blocking(move || peek_latest_cached_opgg_version(&reg))
        .await
        .ok()
        .flatten()
}

async fn fetch_opgg_versions_internal(
    cache: &TieredCache<String, Vec<String>>,
    client: &reqwest::Client,
    rest_base: &str,
    region: &str,
    versions_dir: Option<&Path>,
    ddragon_version_override: Option<&str>,
) -> Vec<String> {
    let cache_key = format!("{}:{}", rest_base, region);
    let disk_path = versions_dir.map(|dir| opgg_versions_file_path(dir, region));

    cache
        .resolve_with_disk(
            TieredDiskLookup {
                key: cache_key,
                ram_ttl: Some(VERSIONS_CACHE_TTL),
                disk_path: disk_path.as_deref(),
            },
            |entry| Some(entry.payload),
            |env| {
                let remaining_secs = crate::storage::envelope_remaining_secs(
                    env.created_at_unix,
                    crate::storage::VERSIONS_DISK_TTL_SECS,
                    crate::storage::now_unix_secs(),
                );
                if remaining_secs == 0 || env.payload.is_empty() {
                    return Err(env);
                }
                let latest = env.payload.first().cloned().unwrap_or_default();
                let ram_max_ttl =
                    Some(Duration::from_secs(remaining_secs).min(VERSIONS_CACHE_TTL));
                Ok(DiskCacheHit {
                    payload: env.payload,
                    patch: latest,
                    ram_max_ttl,
                    ram_stamp: String::new(),
                })
            },
            |disk_env| async move {
                let url = format!("{}/{}/champions/ranked/versions", rest_base, region);
                if let Ok(res) =
                    send_analytics_request(&url, client.get(&url), "analytics versions").await
                    && let Ok(parsed) = res.json::<VersionsResponse>().await
                {
                    let vers: Vec<String> = parsed
                        .data
                        .into_iter()
                        .map(|s| s.trim().to_string())
                        .filter(|s| !s.is_empty())
                        .collect();
                    if !vers.is_empty() {
                        let latest = vers.first().map(String::as_str).unwrap_or("").to_string();
                        return Ok(TieredFetchOutcome::network_persisted(
                            vers,
                            latest,
                            crate::storage::now_unix_secs(),
                            None,
                        ));
                    }
                }

                if let Some(env) = disk_env
                    && !env.payload.is_empty()
                {
                    let latest = env.payload.first().map(String::as_str).unwrap_or("").to_string();
                    return Ok(TieredFetchOutcome::stale_fallback_ram_only(
                        env.payload,
                        latest,
                        Some(STALE_FALLBACK_RAM_TTL),
                    ));
                }

                if let Some(explicit) = ddragon_version_override {
                    return Ok(TieredFetchOutcome::network_uncached(
                        emergency_versions_from_ddragon(Some(explicit)),
                    ));
                }
                let locale = crate::storage::get_active_locale();
                let dd_version = tokio::task::spawn_blocking(move || {
                    crate::build_provider::ddragon::peek_cached_ddragon_version(locale)
                })
                .await
                .ok()
                .flatten();
                Ok(TieredFetchOutcome::network_uncached(
                    emergency_versions_from_ddragon(dd_version.as_deref()),
                ))
            },
            |_| {},
        )
        .await
        .unwrap_or_default()
}

/// Fetches available patch versions from the OP.GG REST API with L1 RAM + L2 `.lz4` disk cache (3h TTL)
/// and Stale-While-Error offline fallback.
pub async fn fetch_opgg_versions_with_cache_dir(
    client: &reqwest::Client,
    rest_base: &str,
    region: &str,
    versions_dir: Option<&Path>,
) -> Vec<String> {
    fetch_opgg_versions_internal(
        &build_provider_caches().opgg_versions,
        client,
        rest_base,
        region,
        versions_dir,
        None,
    )
    .await
}

/// Fetches available patch versions from the OP.GG REST API with in-memory TTL + disk caching.
pub async fn fetch_opgg_versions_from_base(
    client: &reqwest::Client,
    rest_base: &str,
    region: &str,
) -> Vec<String> {
    let dir = if rest_base == OPGG_REST_API_BASE {
        crate::storage::global_paths().map(|p| p.opgg_versions_dir.as_path())
    } else {
        None
    };
    fetch_opgg_versions_with_cache_dir(client, rest_base, region, dir).await
}

/// Fetches available patch versions from the OP.GG REST API.
pub async fn fetch_opgg_versions(client: &reqwest::Client, region: &str) -> Vec<String> {
    fetch_opgg_versions_from_base(client, OPGG_REST_API_BASE, region).await
}

#[cfg(test)]
#[path = "versions_tests.rs"]
mod tests;
