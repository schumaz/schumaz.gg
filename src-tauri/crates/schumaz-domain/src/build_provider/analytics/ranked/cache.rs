use super::super::client::{OPGG_REST_API_BASE, peek_latest_cached_opgg_version};
use super::super::cooldown::send_analytics_request;
use super::parser::RestRankedResponse;
use crate::build_provider::models::DataDragonCache;
use crate::models::{AppLocale, RankedTierListResponse};
use std::path::{Path, PathBuf};
use std::time::Duration;

pub const RANKED_CACHE_TTL: Duration = Duration::from_secs(900);

pub(super) async fn fetch_ranked_response(
    client: &reqwest::Client,
    rest_base: &str,
    region: &str,
    tier: &str,
    version: Option<&str>,
) -> Result<RestRankedResponse, String> {
    let mut url = format!(
        "{}/{}/champions/ranked?tier={}",
        rest_base.trim_end_matches('/'),
        region,
        tier
    );
    if let Some(v) = version
        && !v.trim().is_empty()
    {
        url.push_str(&format!("&version={}", v.trim()));
    }

    let res = send_analytics_request(&url, client.get(&url), "Ranked tier list").await?;
    res.json::<RestRankedResponse>()
        .await
        .map_err(|e| format!("Failed to parse ranked tier list JSON: {}", e))
}

pub fn ranked_tier_list_file_path(
    dir: &Path,
    region: &str,
    tier: &str,
    manual_patch: Option<&str>,
    patch_48h_protection: bool,
    locale: AppLocale,
) -> PathBuf {
    let reg = crate::storage::sanitize_key_component(region);
    let tr = crate::storage::sanitize_key_component(tier);
    let pat = crate::storage::sanitize_key_component(manual_patch.unwrap_or("auto"));
    let prot = if patch_48h_protection { "p1" } else { "p0" };
    dir.join(format!(
        "tier_{reg}_{tr}_{pat}_{prot}_{}.lz4",
        locale.as_str()
    ))
}

pub(crate) fn rehydrate_ranked_names(
    response: &mut RankedTierListResponse,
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

/// Validates a fresh L2 `.lz4` ranked tier-list envelope against TTL and patch rules, rehydrates
/// champion names/icons, and computes any 48h patch-protection RAM TTL bound.
#[allow(clippy::result_large_err)]
pub(crate) fn try_validate_fresh_ranked_disk_envelope(
    mut env: crate::storage::CacheEnvelope<RankedTierListResponse>,
    manual_patch: Option<&str>,
    known_latest: Option<&str>,
    now_unix: u64,
    ddragon: &DataDragonCache,
) -> Result<
    crate::storage::DiskCacheHit<RankedTierListResponse>,
    crate::storage::CacheEnvelope<RankedTierListResponse>,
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
    rehydrate_ranked_names(&mut env.payload, ddragon);
    Ok(crate::storage::DiskCacheHit {
        payload: env.payload,
        patch: env.patch,
        ram_max_ttl,
        ram_stamp: ddragon.version.trim().to_string(),
    })
}

/// Pre-warms a valid (< 48h) Ranked Tier List from `.lz4` disk into RAM on startup.
pub fn prewarm_ranked_tier_list_from_dir(
    dir: &Path,
    region: &str,
    tier: &str,
    manual_patch: Option<&str>,
    patch_48h_protection: bool,
    locale: AppLocale,
    ddragon: &DataDragonCache,
) -> bool {
    let path = ranked_tier_list_file_path(
        dir,
        region,
        tier,
        manual_patch,
        patch_48h_protection,
        locale,
    );
    let cache = &crate::build_provider::cache::build_provider_caches().ranked_tiers;
    let Some(env) = cache.read_disk(&path) else {
        return false;
    };
    let known_latest = peek_latest_cached_opgg_version(region);
    let Ok(hit) = try_validate_fresh_ranked_disk_envelope(
        env,
        manual_patch,
        known_latest.as_deref(),
        crate::storage::now_unix_secs(),
        ddragon,
    ) else {
        return false;
    };
    let cache_key = format!(
        "{}:{}:{}:{}:{}:{}",
        OPGG_REST_API_BASE,
        region,
        tier,
        manual_patch.unwrap_or(""),
        patch_48h_protection,
        locale.as_str()
    );
    cache.insert_ram_with_ttl_and_stamp(cache_key, hit.patch, hit.payload, hit.ram_max_ttl, hit.ram_stamp);
    true
}
