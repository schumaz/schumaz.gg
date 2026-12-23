use super::analytics::{
    RestAnalysisParseOptions, fetch_opgg_mcp_depth_items, fetch_opgg_versions_from_base,
    parse_opgg_analysis_with_options, resolve_champion_most_played_lane,
};
use super::cache::{
    BUILD_CACHE_TTL, build_cache_file_path_for, build_provider_caches, enrich_cached_build,
    fallback_aware_cache_timing, try_get_fresh_disk_build,
};
use super::fallback::champion_default_lane;
use super::models::{ChampionBuild, DataDragonCache};
use super::query::BuildQuery;
use super::service_entry_points::resolve_arena_build_or_fallback;
#[cfg(test)]
use super::cache::try_get_ram_cached_build;
#[cfg(test)]
use super::service_entry_points::*;
pub use super::service_helpers::FastSpellRecommendation;
use super::service_helpers::{
    FallbackBuild, MCP_DEPTH_TIMEOUT, extract_fast_spells_from_rest,
    fetch_rest_with_patch_protection, resolve_build_fallback, send_build_fast_spells,
    should_fetch_mcp_depth, spawn_lane_roster_lookup,
};
use super::spells::ddragon_mode_for_queue;
use crate::models::{is_arena_queue, queue_supports_runes, queue_supports_spells};
use crate::storage::{TieredDiskLookup, TieredFetchOutcome};
use std::sync::Mutex;
use std::time::Instant;

/// Core build resolution pipeline backed by `BuildQuery`, `TieredCache`, and `Singleflight`.
pub async fn resolve_recommended_build(
    client: &reqwest::Client,
    query: &BuildQuery<'_>,
    ddragon_cache: &DataDragonCache,
    mut fast_spells_tx: Option<tokio::sync::oneshot::Sender<FastSpellRecommendation>>,
) -> Result<ChampionBuild, String> {
    let queue_id = query.canonical_queue_id();
    let started = Instant::now();
    let detail = format!("champ_id={} queue_id={queue_id}", query.champion_id);
    let champ_name = ddragon_cache
        .champions
        .get(&query.champion_id)
        .map(|c| c.key_name.as_str())
        .unwrap_or("Unknown");

    if is_arena_queue(queue_id) {
        let _ = fast_spells_tx.take();
        return Ok(resolve_arena_build_or_fallback(
            client,
            query,
            champ_name,
            ddragon_cache,
            started,
            &detail,
        )
        .await);
    }

    let cache_key = query.cache_key();
    let disk_path = query
        .builds_dir
        .map(|dir| build_cache_file_path_for(dir, query));
    let fast_tx_slot = Mutex::new(fast_spells_tx);
    let result = build_provider_caches()
        .builds
        .resolve_with_disk(
            TieredDiskLookup {
                key: cache_key,
                ram_ttl: Some(BUILD_CACHE_TTL),
                disk_path: disk_path.as_deref(),
            },
            |mut entry| {
                enrich_cached_build(&mut entry.payload, query, ddragon_cache);
                Some(entry.payload)
            },
            |env| try_get_fresh_disk_build(env, query, ddragon_cache),
            |disk_env| {
                let fast_tx_slot = &fast_tx_slot;
                async move {
                    let mut leader_fast_tx = fast_tx_slot.lock().ok().and_then(|mut g| g.take());
                    let is_aram = query.is_aram();
                    let mode = super::fallback::analytics_rest_mode_for_queue(queue_id);
                    let spell_mode = ddragon_mode_for_queue(queue_id);
                    let supports_runes = queue_supports_runes(queue_id);
                    let supports_spells = queue_supports_spells(queue_id);
                    let target_region = query.target_region();
                    let target_tier = query.target_tier();
                    let manual_patch_trimmed = query.manual_patch_trimmed();

                    let available_versions =
                        fetch_opgg_versions_from_base(client, query.rest_base, target_region).await;
                    let initial_patch = if !manual_patch_trimmed.is_empty() {
                        manual_patch_trimmed.to_string()
                    } else {
                        available_versions.first().cloned().unwrap_or_default()
                    };

                    let target_position: Option<String> = if is_aram {
                        None
                    } else if let Some(p) = query.position
                        && !p.trim().is_empty()
                        && p != "auto"
                    {
                        Some(p.to_lowercase())
                    } else {
                        let initial_patch_opt =
                            (!initial_patch.is_empty()).then_some(initial_patch.as_str());
                        let resolved = resolve_champion_most_played_lane(
                            client,
                            query.champion_id,
                            target_region,
                            target_tier,
                            initial_patch_opt,
                        )
                        .await
                        .unwrap_or_else(|_| champion_default_lane(champ_name).to_string());
                        Some(resolved)
                    };
                    let is_jungle = target_position
                        .as_deref()
                        .is_some_and(|p| p.eq_ignore_ascii_case("jungle"));

                    let fetch_outcome = fetch_rest_with_patch_protection(
                        client,
                        query,
                        mode,
                        target_position.as_deref(),
                        &available_versions,
                        initial_patch,
                    )
                    .await;

                    if supports_spells
                        && let Ok(ref json_res) = fetch_outcome.result
                        && let Some(fast) = extract_fast_spells_from_rest(
                            json_res,
                            query.champion_id,
                            is_jungle,
                            queue_id,
                            ddragon_cache,
                        )
                        && let Some(tx) = leader_fast_tx.take()
                    {
                        let _ = tx.send(fast);
                    }

                    let (mcp_depth_opt, lane_roster_opt) = if fetch_outcome.result.is_ok() {
                        let effective_patch_opt = (!fetch_outcome.effective_patch.is_empty())
                            .then_some(fetch_outcome.effective_patch.as_str());
                        let lane_roster_handle = spawn_lane_roster_lookup(
                            client,
                            query,
                            target_position.as_ref(),
                            &fetch_outcome.effective_tier,
                            effective_patch_opt,
                        );
                        let mcp_depth_fut = async {
                            if !should_fetch_mcp_depth(
                                &available_versions,
                                &fetch_outcome.effective_patch,
                                fetch_outcome.patch_fallback_applied,
                            ) {
                                return None;
                            }
                            tokio::time::timeout(
                                MCP_DEPTH_TIMEOUT,
                                fetch_opgg_mcp_depth_items(
                                    client,
                                    query.mcp_endpoint,
                                    champ_name,
                                    mode,
                                    target_position.as_deref(),
                                    &fetch_outcome.effective_tier,
                                ),
                            )
                            .await
                            .ok()
                            .and_then(|res| res.ok())
                        };
                        let lane_roster_fut = async {
                            match lane_roster_handle {
                                Some(h) => h.await.ok().flatten(),
                                None => None,
                            }
                        };
                        tokio::join!(mcp_depth_fut, lane_roster_fut)
                    } else {
                        (None, None)
                    };
                    let mut fetched_ok = false;
                    let parsed_build = match fetch_outcome.result {
                        Ok(ref json_res) => parse_opgg_analysis_with_options(
                            json_res,
                            RestAnalysisParseOptions {
                                champion_id: query.champion_id,
                                champion_name: champ_name,
                                supports_runes,
                                spell_mode: Some(spell_mode),
                                ddragon: Some(ddragon_cache),
                                spells_catalog: Some(&ddragon_cache.spells),
                                allowed_lane_champions: lane_roster_opt.as_ref(),
                                position_override: target_position.as_deref(),
                                mcp_depth_override: mcp_depth_opt,
                            },
                        )
                        .ok(),
                        Err(_) => None,
                    };

                    let mut build = if let Some(b) = parsed_build {
                        fetched_ok = true;
                        b
                    } else {
                        match resolve_build_fallback(
                            client,
                            query,
                            ddragon_cache,
                            disk_env,
                            &mut leader_fast_tx,
                            target_position.as_deref(),
                            &fetch_outcome.effective_tier,
                        )
                        .await
                        {
                            FallbackBuild::Stale(stale) => {
                                return Ok(TieredFetchOutcome::stale_fallback(stale));
                            }
                            FallbackBuild::Mcp(mcp_build) => {
                                fetched_ok = true;
                                mcp_build
                            }
                            FallbackBuild::Synthetic(synthetic) => synthetic,
                        }
                    };

                    build.active_position = target_position.unwrap_or_default();
                    build.active_tier = fetch_outcome.effective_tier;
                    build.active_region = target_region.to_string();
                    build.active_patch = fetch_outcome.effective_patch.clone();
                    build.available_patches = available_versions;
                    build.patch_fallback_applied = fetch_outcome.patch_fallback_applied;
                    build.patch_protection_remaining_hours =
                        fetch_outcome.patch_protection_remaining_hours;
                    build.supports_runes = supports_runes;
                    build.supports_spells = supports_spells;

                    enrich_cached_build(&mut build, query, ddragon_cache);
                    if supports_spells && let Some(tx) = leader_fast_tx.take() {
                        let _ = tx.send(FastSpellRecommendation {
                            champion_id: query.champion_id,
                            spell1_id: build.spell1_id,
                            spell2_id: build.spell2_id,
                            is_jungle,
                        });
                    }

                    if fetched_ok {
                        let (disk_created_at, ram_max_ttl) = fallback_aware_cache_timing(
                            query.effective_now_unix(),
                            fetch_outcome.patch_fallback_applied,
                            fetch_outcome.patch_protection_remaining_seconds,
                        );
                        return Ok(TieredFetchOutcome::network_persisted(
                            build,
                            fetch_outcome.effective_patch,
                            disk_created_at,
                            ram_max_ttl,
                        ));
                    }
                    Ok(TieredFetchOutcome::stale_fallback(build))
                }
            },
            |source| {
                crate::logging::record_data_resolution(
                    "build",
                    source.as_metric_str(),
                    started.elapsed().as_millis(),
                    &detail,
                );
            },
        )
        .await;

    if let Ok(ref build) = result
        && let Ok(mut guard) = fast_tx_slot.lock()
        && guard.is_some()
    {
        send_build_fast_spells(&mut guard, query.champion_id, build);
    }

    result
}

#[cfg(test)]
#[path = "service_tests.rs"]
mod tests;

#[cfg(test)]
#[path = "service_patch_tests.rs"]
mod patch_tests;

#[cfg(test)]
#[path = "service_spells_tests.rs"]
mod spells_tests;

#[cfg(test)]
#[path = "service_irelia_tests.rs"]
mod irelia_tests;

#[cfg(test)]
#[path = "service_fallback_tests.rs"]
mod fallback_tests;
