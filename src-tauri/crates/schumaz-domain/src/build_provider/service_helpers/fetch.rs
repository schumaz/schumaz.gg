use super::super::analytics::{
    McpDepthItems, fetch_opgg_mcp_depth_items, fetch_opgg_rest_champion_analysis_req,
};
use super::super::models::DataDragonCache;
use super::super::patch::{extract_patch_trend_timestamps, resolve_effective_patch};
use super::super::query::{BuildQuery, RestAnalysisRequest};
use super::{
    ARAM_MIN_TIER_SAMPLE, FastSpellRecommendation, MCP_DEPTH_TIMEOUT,
    extract_fast_spells_from_rest, should_fetch_mcp_depth, spawn_lane_roster_lookup,
};
use std::collections::HashSet;

pub(in super::super) struct RestFetchOutcome {
    pub(in super::super) result: Result<serde_json::Value, String>,
    pub(in super::super) effective_patch: String,
    pub(in super::super) effective_tier: String,
    pub(in super::super) patch_fallback_applied: bool,
    pub(in super::super) patch_protection_remaining_hours: Option<u32>,
    pub(in super::super) patch_protection_remaining_seconds: Option<u64>,
}

pub(in super::super) struct BuildNetworkFetchParams<'a> {
    pub(in super::super) query: &'a BuildQuery<'a>,
    pub(in super::super) ddragon_cache: &'a DataDragonCache,
    pub(in super::super) champ_name: &'a str,
    pub(in super::super) mode: &'a str,
    pub(in super::super) queue_id: i32,
    pub(in super::super) supports_spells: bool,
    pub(in super::super) is_jungle: bool,
    pub(in super::super) target_position: Option<&'a str>,
    pub(in super::super) available_versions: &'a [String],
    pub(in super::super) initial_patch: String,
}

pub(in super::super) struct NetworkBuildFetchOutcome {
    pub(in super::super) rest: RestFetchOutcome,
    pub(in super::super) mcp_depth: Option<McpDepthItems>,
    pub(in super::super) lane_roster: Option<HashSet<i32>>,
}

fn extract_rest_play_count(json: &serde_json::Value) -> Option<u64> {
    json.pointer("/data/summary/average_stats/play")
        .or_else(|| json.pointer("/data/average_stats/play"))
        .and_then(|v| v.as_u64())
}

fn rest_payload_has_items(json: &serde_json::Value) -> bool {
    let analysis = json
        .get("data")
        .or_else(|| json.pointer("/result/data"))
        .unwrap_or(json);
    let has_non_empty = |ptr: &str| {
        analysis
            .pointer(ptr)
            .and_then(|v| v.as_array())
            .is_some_and(|arr| !arr.is_empty())
    };
    has_non_empty("/core_items")
        || has_non_empty("/items/core")
        || has_non_empty("/last_items")
        || has_non_empty("/items/situational")
}

async fn fetch_mcp_depth_bounded(
    client: &reqwest::Client,
    mcp_endpoint: &str,
    champ_name: &str,
    mode: &str,
    target_position: Option<&str>,
    tier: &str,
) -> Option<McpDepthItems> {
    tokio::time::timeout(
        MCP_DEPTH_TIMEOUT,
        fetch_opgg_mcp_depth_items(client, mcp_endpoint, champ_name, mode, target_position, tier),
    )
    .await
    .ok()
    .and_then(|res| res.ok())
}

pub(in super::super) async fn fetch_rest_with_patch_protection(
    client: &reqwest::Client,
    query: &BuildQuery<'_>,
    mode: &str,
    target_position: Option<&str>,
    available_versions: &[String],
    mut effective_patch: String,
) -> RestFetchOutcome {
    let target_region = query.target_region();
    let mut effective_tier = query.target_tier().to_string();
    let manual_patch_trimmed = query.manual_patch_trimmed();
    let mut patch_fallback_applied = false;
    let mut patch_protection_remaining_hours = None;
    let mut patch_protection_remaining_seconds = None;
    let now_unix = query.effective_now_unix();

    let mut result = if manual_patch_trimmed.is_empty() {
        let probe_res = fetch_opgg_rest_champion_analysis_req(
            client,
            &RestAnalysisRequest {
                rest_base: query.rest_base,
                region: target_region,
                mode,
                champion_id: query.champion_id,
                position: target_position,
                tier: &effective_tier,
                version: Some(&effective_patch),
            },
        )
        .await;
        match probe_res {
            Ok(probe_json) => {
                let latest_patch = available_versions
                    .first()
                    .map(String::as_str)
                    .unwrap_or(&effective_patch);
                let prev_patch = available_versions.get(1).map(String::as_str);
                let (created_at_iso, prev_patch_created_at_iso) =
                    extract_patch_trend_timestamps(&probe_json, latest_patch, prev_patch);
                let play_count = extract_rest_play_count(&probe_json);
                let selection = resolve_effective_patch(
                    available_versions,
                    created_at_iso,
                    prev_patch_created_at_iso,
                    play_count,
                    now_unix,
                    None,
                    query.patch_48h_protection,
                );
                effective_patch = selection.effective_patch;
                patch_fallback_applied = selection.fallback_applied;
                patch_protection_remaining_hours = selection.remaining_hours;
                patch_protection_remaining_seconds = selection.remaining_seconds;
                if patch_fallback_applied {
                    fetch_opgg_rest_champion_analysis_req(
                        client,
                        &RestAnalysisRequest {
                            rest_base: query.rest_base,
                            region: target_region,
                            mode,
                            champion_id: query.champion_id,
                            position: target_position,
                            tier: &effective_tier,
                            version: Some(&effective_patch),
                        },
                    )
                    .await
                } else {
                    Ok(probe_json)
                }
            }
            Err(e) => Err(e),
        }
    } else {
        fetch_opgg_rest_champion_analysis_req(
            client,
            &RestAnalysisRequest {
                rest_base: query.rest_base,
                region: target_region,
                mode,
                champion_id: query.champion_id,
                position: target_position,
                tier: &effective_tier,
                version: Some(&effective_patch),
            },
        )
        .await
    };

    // Automatic ARAM tier fallback (`emerald_plus` -> `all`) when explicit tier sample is too small
    if mode.eq_ignore_ascii_case("aram") && !effective_tier.eq_ignore_ascii_case("all") {
        let (needs_broader_sample, prev_play, prev_has_items) = match &result {
            Ok(json) => {
                let play = extract_rest_play_count(json).unwrap_or(0);
                let has_items = rest_payload_has_items(json);
                (play < ARAM_MIN_TIER_SAMPLE || !has_items, play, has_items)
            }
            Err(_) => (true, 0, false),
        };

        if needs_broader_sample
            && let Ok(all_json) = fetch_opgg_rest_champion_analysis_req(
                client,
                &RestAnalysisRequest {
                    rest_base: query.rest_base,
                    region: target_region,
                    mode,
                    champion_id: query.champion_id,
                    position: target_position,
                    tier: "all",
                    version: Some(&effective_patch),
                },
            )
            .await
        {
            let all_has_items = rest_payload_has_items(&all_json);
            let all_play = extract_rest_play_count(&all_json).unwrap_or(0);
            if all_has_items && (!prev_has_items || all_play > prev_play) {
                result = Ok(all_json);
                effective_tier = "all".to_string();
            }
        }
    }

    RestFetchOutcome {
        result,
        effective_patch,
        effective_tier,
        patch_fallback_applied,
        patch_protection_remaining_hours,
        patch_protection_remaining_seconds,
    }
}

/// Executes REST analysis (with 48h patch protection and ARAM tier fallback) concurrently with
/// speculative MCP 4th–6th item depth when on the live latest patch (`!manual_patch`).
/// Emits fast spells as soon as REST responds (without waiting for slow MCP), spawns lane roster
/// lookup immediately after REST succeeds, and safely discards the speculative MCP result whenever
/// 48h patch fallback or ARAM `"all"` tier fallback invalidates it (refetching only when needed).
pub(in super::super) async fn fetch_build_network_data(
    client: &reqwest::Client,
    params: BuildNetworkFetchParams<'_>,
    leader_fast_tx: &mut Option<tokio::sync::oneshot::Sender<FastSpellRecommendation>>,
) -> NetworkBuildFetchOutcome {
    let target_tier = params.query.target_tier();
    let manual_patch = !params.query.manual_patch_trimmed().is_empty();
    let speculative_mcp = !manual_patch
        && should_fetch_mcp_depth(params.available_versions, &params.initial_patch, false);

    let rest_stage_fut = async {
        let rest = fetch_rest_with_patch_protection(
            client,
            params.query,
            params.mode,
            params.target_position,
            params.available_versions,
            params.initial_patch,
        )
        .await;

        if params.supports_spells
            && let Ok(ref json_res) = rest.result
            && let Some(fast) = extract_fast_spells_from_rest(
                json_res,
                params.query.champion_id,
                params.is_jungle,
                params.queue_id,
                params.ddragon_cache,
            )
            && let Some(tx) = leader_fast_tx.take()
        {
            let _ = tx.send(fast);
        }

        let lane_roster_handle = rest
            .result
            .is_ok()
            .then(|| {
                let effective_patch_opt = (!rest.effective_patch.is_empty())
                    .then_some(rest.effective_patch.as_str());
                spawn_lane_roster_lookup(
                    client,
                    params.query,
                    params.target_position,
                    &rest.effective_tier,
                    effective_patch_opt,
                )
            })
            .flatten();

        (rest, lane_roster_handle)
    };

    let speculative_mcp_fut = async {
        if !speculative_mcp {
            return None;
        }
        fetch_mcp_depth_bounded(
            client,
            params.query.mcp_endpoint,
            params.champ_name,
            params.mode,
            params.target_position,
            target_tier,
        )
        .await
    };

    let ((rest, lane_roster_handle), speculative_mcp_opt) =
        tokio::join!(rest_stage_fut, speculative_mcp_fut);

    let (mcp_depth, lane_roster) = if rest.result.is_ok() {
        let wants_mcp_depth = should_fetch_mcp_depth(
            params.available_versions,
            &rest.effective_patch,
            rest.patch_fallback_applied,
        );
        let tier_unchanged = rest.effective_tier.eq_ignore_ascii_case(target_tier);
        let speculative_usable = speculative_mcp && tier_unchanged;

        let mcp_depth_fut = async {
            if !wants_mcp_depth {
                return None;
            }
            if speculative_usable {
                return speculative_mcp_opt;
            }
            fetch_mcp_depth_bounded(
                client,
                params.query.mcp_endpoint,
                params.champ_name,
                params.mode,
                params.target_position,
                &rest.effective_tier,
            )
            .await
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

    NetworkBuildFetchOutcome {
        rest,
        mcp_depth,
        lane_roster,
    }
}

#[cfg(test)]
#[path = "fetch_tests.rs"]
mod tests;
