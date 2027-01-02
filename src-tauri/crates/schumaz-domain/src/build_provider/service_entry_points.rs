use super::analytics::{
    ARENA_BUILD_CACHE_TTL, ArenaBuildQuery, OPGG_REST_API_BASE, arena_build_cache_key,
    arena_build_file_path, fetch_aram_mayhem_augments_for_locale, fetch_aram_tier_list,
    fetch_arena_champion_build, fetch_arena_champion_build_with_query, fetch_arena_tier_list,
    fetch_ranked_tier_list, peek_latest_cached_arena_version_async,
    peek_latest_cached_opgg_version_async, shared_http_client,
    try_validate_fresh_arena_build_disk_envelope,
};
use super::cache::{
    BUILD_CACHE_TTL, build_cache_file_path_for, build_provider_caches, has_fresh_ram_build,
    try_get_fresh_disk_build,
};
use super::ddragon::{
    enrich_build_with_ddragon_for_queue, get_local_ddragon_cache_for_locale,
    get_or_init_ddragon_cache, get_or_init_ddragon_cache_for_locale,
};
use super::fallback::build_fallback_champion_build_with_ddragon;
use super::models::{ChampionBuild, DataDragonCache};
use super::query::BuildQuery;
use super::service::resolve_recommended_build;
use super::service_helpers::FastSpellRecommendation;
use crate::models::{
    AramAugmentEntry, AramChampionRank, AramMode, ArenaTierListResponse, QUEUE_ARAM,
    QUEUE_ARAM_MAYHEM, QUEUE_SOLO_DUO, RankedTierListResponse, is_arena_queue,
};
use std::time::Instant;

pub(super) async fn resolve_arena_build_or_fallback(
    client: &reqwest::Client,
    query: &BuildQuery<'_>,
    champ_name: &str,
    ddragon_cache: &DataDragonCache,
    started: Instant,
    detail: &str,
) -> ChampionBuild {
    let queue_id = query.canonical_queue_id();
    let arena_dir = query.arena_dir();
    let now_unix = query.effective_now_unix();
    match fetch_arena_champion_build_with_query(
        client,
        &ArenaBuildQuery {
            rest_base: query.rest_base,
            champion_id: query.champion_id,
            patch: query.patch,
            patch_48h_protection: query.patch_48h_protection,
            now_unix,
            locale: query.locale,
            arena_dir,
        },
        ddragon_cache,
    )
    .await
    {
        Ok(build) => build,
        Err(_) => {
            let mut fallback = build_fallback_champion_build_with_ddragon(
                query.champion_id,
                champ_name,
                queue_id,
                Some(ddragon_cache),
            );
            enrich_build_with_ddragon_for_queue(&mut fallback, ddragon_cache, queue_id);
            crate::logging::record_data_resolution(
                "arena_build",
                "stale_fallback",
                started.elapsed().as_millis(),
                detail,
            );
            fallback
        }
    }
}

/// Resolves a recommended champion build from a `BuildQuery`, initializing DataDragon for `query.locale`.
pub async fn resolve_recommended_build_with_query(
    client: &reqwest::Client,
    query: &BuildQuery<'_>,
    fast_spells_tx: Option<tokio::sync::oneshot::Sender<FastSpellRecommendation>>,
) -> Result<ChampionBuild, String> {
    let ddragon_cache = get_or_init_ddragon_cache_for_locale(client, query.locale).await?;
    resolve_recommended_build(client, query, &ddragon_cache, fast_spells_tx).await
}

pub async fn get_recommended_build_with_filters(
    client: &reqwest::Client,
    champion_id: i32,
    queue_id: i32,
    position: Option<&str>,
    tier: Option<&str>,
    region: Option<&str>,
    patch: Option<&str>,
) -> Result<ChampionBuild, String> {
    let query = BuildQuery::new(champion_id, queue_id).with_filters(position, tier, region, patch);
    resolve_recommended_build_with_query(client, &query, None).await
}

/// Production entry point to obtain recommended build for champion.
pub async fn get_recommended_build(
    client: &reqwest::Client,
    champion_id: i32,
    queue_id: i32,
) -> Result<ChampionBuild, String> {
    let query = BuildQuery::new(champion_id, queue_id);
    resolve_recommended_build_with_query(client, &query, None).await
}

/// Domain service entry point for IPC commands requesting a champion build without filters.
pub async fn get_recommended_build_for_champion_service(
    champion_id: i32,
    queue_id: Option<i32>,
) -> Result<ChampionBuild, String> {
    let http_client = shared_http_client();
    let q_id = queue_id.unwrap_or(QUEUE_SOLO_DUO);
    get_recommended_build(http_client, champion_id, q_id).await
}

/// Returns `true` when `query` already has a non-expired build entry in L1 RAM.
pub(crate) fn is_build_fresh_in_ram(query: &BuildQuery<'_>) -> bool {
    let caches = build_provider_caches();
    if is_arena_queue(query.canonical_queue_id()) {
        let manual = (!query.manual_patch_trimmed().is_empty()).then_some(query.manual_patch_trimmed());
        let key = arena_build_cache_key(
            query.rest_base, query.champion_id, manual, query.patch_48h_protection, query.locale,
        );
        has_fresh_ram_build(&caches.arena_builds, &key, ARENA_BUILD_CACHE_TTL)
    } else {
        has_fresh_ram_build(&caches.builds, &query.cache_key(), BUILD_CACHE_TTL)
    }
}

pub(crate) async fn prewarm_cached_build_from_disk_with_latest(
    query: &BuildQuery<'_>,
    known_latest_override: Option<Option<&str>>,
    ddragon_cache: &DataDragonCache,
) -> bool {
    if query.champion_id <= 0 {
        return false;
    }
    let caches = build_provider_caches();
    let manual = (!query.manual_patch_trimmed().is_empty()).then_some(query.manual_patch_trimmed());
    if is_arena_queue(query.canonical_queue_id()) {
        let cache = &caches.arena_builds;
        let key = arena_build_cache_key(
            query.rest_base, query.champion_id, manual, query.patch_48h_protection, query.locale,
        );
        if has_fresh_ram_build(cache, &key, ARENA_BUILD_CACHE_TTL) {
            return false;
        }
        let Some(dir) = query.arena_dir() else { return false };
        let path = arena_build_file_path(dir, query.champion_id, manual, query.patch_48h_protection, query.locale);
        let Some(env) = cache.read_disk_async(&path).await else { return false };
        let latest = match known_latest_override {
            Some(v) => v.map(str::to_string),
            None if manual.is_none() && query.rest_base == OPGG_REST_API_BASE => {
                peek_latest_cached_arena_version_async().await
            }
            None => None,
        };
        let Ok(hit) = try_validate_fresh_arena_build_disk_envelope(
            env, manual, latest.as_deref(), query.effective_now_unix(), query.locale, ddragon_cache,
        ) else {
            return false;
        };
        return cache.promote_ram_with_ttl_and_stamp(
            key, Some(ARENA_BUILD_CACHE_TTL), hit.patch, hit.payload, hit.ram_max_ttl, hit.ram_stamp,
        );
    }

    let cache = &caches.builds;
    let key = query.cache_key();
    if has_fresh_ram_build(cache, &key, BUILD_CACHE_TTL) {
        return false;
    }
    let Some(dir) = query.builds_dir else { return false };
    let path = build_cache_file_path_for(dir, query);
    let Some(env) = cache.read_disk_async(&path).await else { return false };
    let latest = match known_latest_override {
        Some(v) => v.map(str::to_string),
        None if manual.is_none() && query.rest_base == OPGG_REST_API_BASE => {
            peek_latest_cached_opgg_version_async(query.target_region()).await
        }
        None => None,
    };
    let Ok(hit) = try_get_fresh_disk_build(env, query, latest.as_deref(), ddragon_cache) else {
        return false;
    };
    cache.promote_ram_with_ttl_and_stamp(
        key, Some(BUILD_CACHE_TTL), hit.patch, hit.payload, hit.ram_max_ttl, hit.ram_stamp,
    )
}

/// Local-only disk-to-RAM build pre-warm (zero HTTP, never enters network `Singleflight`).
pub async fn prewarm_cached_build_from_disk_with_query(
    query: &BuildQuery<'_>,
    ddragon_cache: &DataDragonCache,
) -> bool {
    prewarm_cached_build_from_disk_with_latest(query, None, ddragon_cache).await
}

/// Strictly local fire-and-forget pre-warm: checks L1 RAM and, on miss, promotes a fresh `.lz4`
/// build envelope from disk into L1 RAM via `spawn_blocking` without network requests or
/// blocking network `Singleflight`.
pub async fn prewarm_cached_build_from_disk_service(
    champion_id: i32,
    queue_id: Option<i32>,
    position: Option<&str>,
    tier: Option<&str>,
    region: Option<&str>,
    patch: Option<&str>,
) -> bool {
    if champion_id <= 0 {
        return false;
    }
    let q_id = queue_id.unwrap_or(QUEUE_SOLO_DUO);
    let query = BuildQuery::new(champion_id, q_id).with_filters(position, tier, region, patch);
    if is_build_fresh_in_ram(&query) {
        return false;
    }
    let Some(ddragon) = get_local_ddragon_cache_for_locale(query.locale).await else {
        return false;
    };
    prewarm_cached_build_from_disk_with_query(&query, &ddragon).await
}

#[cfg(test)]
#[path = "service_prewarm_tests.rs"]
mod prewarm_tests;

/// Domain service entry point for fetching ARAM / ARAM Mayhem tier list.
pub async fn get_aram_tier_list_service(mode: AramMode) -> Result<Vec<AramChampionRank>, String> {
    let http_client = shared_http_client();
    let ddragon = get_or_init_ddragon_cache(http_client).await?;
    fetch_aram_tier_list(http_client, mode, &ddragon).await
}

/// Domain service entry point for fetching ARAM Mayhem augments for the active locale.
pub async fn get_aram_mayhem_augments_service(
    champion_key: &str,
) -> Result<Vec<AramAugmentEntry>, String> {
    let http_client = shared_http_client();
    let locale = crate::storage::get_active_locale();
    let ddragon = get_or_init_ddragon_cache_for_locale(http_client, locale).await?;
    fetch_aram_mayhem_augments_for_locale(http_client, champion_key, locale, &ddragon).await
}

/// Domain service entry point for fetching the Ranked Solo/Duo tier list.
pub async fn get_ranked_tier_list_service(
    region: Option<&str>,
    tier: Option<&str>,
    patch: Option<&str>,
) -> Result<RankedTierListResponse, String> {
    let http_client = shared_http_client();
    let ddragon = get_or_init_ddragon_cache(http_client).await?;
    fetch_ranked_tier_list(http_client, region, tier, patch, &ddragon).await
}

/// Domain service entry point for fetching a read-only Ranked champion build preview.
pub async fn get_ranked_champion_build_service(
    champion_id: i32,
    position: Option<&str>,
    tier: Option<&str>,
    region: Option<&str>,
    patch: Option<&str>,
) -> Result<ChampionBuild, String> {
    let http_client = shared_http_client();
    get_recommended_build_with_filters(
        http_client,
        champion_id,
        QUEUE_SOLO_DUO,
        position,
        tier,
        region,
        patch,
    )
    .await
}

/// Domain service entry point for fetching the Arena (`CHERRY`) tier list.
pub async fn get_arena_tier_list_service(
    patch: Option<&str>,
) -> Result<ArenaTierListResponse, String> {
    let http_client = shared_http_client();
    let ddragon = get_or_init_ddragon_cache(http_client).await?;
    fetch_arena_tier_list(http_client, patch, &ddragon).await
}

/// Domain service entry point for fetching a read-only Arena (`CHERRY`) champion build preview.
pub async fn get_arena_champion_build_service(
    champion_id: i32,
    patch: Option<&str>,
) -> Result<ChampionBuild, String> {
    let http_client = shared_http_client();
    let ddragon = get_or_init_ddragon_cache(http_client).await?;
    fetch_arena_champion_build(http_client, champion_id, patch, &ddragon).await
}

/// Maps an ARAM sub-mode to its corresponding Riot queue ID.
pub const fn aram_mode_to_queue_id(mode: AramMode) -> i32 {
    match mode {
        AramMode::Aram => QUEUE_ARAM,
        AramMode::AramMayhem => QUEUE_ARAM_MAYHEM,
    }
}

/// Domain service entry point for fetching a read-only ARAM or ARAM Mayhem champion build preview.
pub async fn get_aram_champion_build_service(
    champion_id: i32,
    mode: AramMode,
    tier: Option<&str>,
    region: Option<&str>,
    patch: Option<&str>,
) -> Result<ChampionBuild, String> {
    let http_client = shared_http_client();
    let queue_id = aram_mode_to_queue_id(mode);
    get_recommended_build_with_filters(http_client, champion_id, queue_id, None, tier, region, patch)
        .await
}
