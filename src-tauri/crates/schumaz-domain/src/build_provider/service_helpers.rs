mod fetch;

use super::analytics::{McpBuildOutcome, get_recommended_build_with_endpoint_outcome};
use super::ddragon::enrich_build_with_ddragon_for_queue_with_flash_key_and_locale;
use super::models::{ChampionBuild, DataDragonCache};
use super::query::BuildQuery;
use super::spells::{ddragon_mode_for_queue, extract_summoner_spell_pairs_for_mode};
use crate::models::queue_supports_spells;
pub(super) use fetch::{BuildNetworkFetchParams, fetch_build_network_data};
use std::time::Duration;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FastSpellRecommendation {
    pub champion_id: i32,
    pub spell1_id: i32,
    pub spell2_id: i32,
    pub is_jungle: bool,
}

pub(super) const MCP_DEPTH_TIMEOUT: Duration = Duration::from_millis(2500);
pub(super) const ARAM_MIN_TIER_SAMPLE: u64 = 100;

pub(super) enum FallbackBuild {
    Stale(ChampionBuild),
    Mcp(ChampionBuild),
    Synthetic(ChampionBuild),
}

pub(super) fn extract_fast_spells_from_rest(
    json_res: &serde_json::Value,
    champion_id: i32,
    is_jungle: bool,
    queue_id: i32,
    ddragon_cache: &DataDragonCache,
) -> Option<FastSpellRecommendation> {
    if !queue_supports_spells(queue_id) {
        return None;
    }
    let analysis = json_res
        .get("data")
        .or_else(|| json_res.pointer("/result/data"))
        .unwrap_or(json_res);
    let has_spells = analysis
        .get("summoner_spells")
        .or_else(|| analysis.get("spells"))
        .is_some();
    if !has_spells {
        return None;
    }
    let mode = ddragon_mode_for_queue(queue_id);
    let ((s1, s2), _) = extract_summoner_spell_pairs_for_mode(
        analysis,
        is_jungle,
        Some(mode),
        Some(&ddragon_cache.spells),
    );
    if s1 > 0 && s2 > 0 && s1 != s2 {
        Some(FastSpellRecommendation {
            champion_id,
            spell1_id: s1,
            spell2_id: s2,
            is_jungle,
        })
    } else {
        None
    }
}

pub(super) fn send_build_fast_spells(
    fast_spells_tx: &mut Option<tokio::sync::oneshot::Sender<FastSpellRecommendation>>,
    champion_id: i32,
    build: &ChampionBuild,
) {
    if !build.supports_spells {
        let _ = fast_spells_tx.take();
        return;
    }
    if let Some(tx) = fast_spells_tx.take() {
        let _ = tx.send(FastSpellRecommendation {
            champion_id,
            spell1_id: build.spell1_id,
            spell2_id: build.spell2_id,
            is_jungle: build.active_position.eq_ignore_ascii_case("jungle"),
        });
    }
}

/// Returns `true` when OP.GG MCP (which always serves the latest live patch without a `version`
/// parameter) aligns with `effective_patch` and is safe to merge as 4th–6th item depth.
pub(super) fn should_fetch_mcp_depth(
    available_versions: &[String],
    effective_patch: &str,
    patch_fallback_applied: bool,
) -> bool {
    if patch_fallback_applied {
        return false;
    }
    let eff = effective_patch.trim();
    if eff.is_empty() {
        return true;
    }
    match available_versions
        .first()
        .map(String::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        Some(latest) => eff == latest,
        None => true,
    }
}

pub(super) fn spawn_lane_roster_lookup(
    client: &reqwest::Client,
    query: &BuildQuery<'_>,
    target_position: Option<&str>,
    tier: &str,
    version: Option<&str>,
) -> Option<tokio::task::JoinHandle<Option<std::collections::HashSet<i32>>>> {
    let lane = target_position?.to_string();
    let (c, base, reg, tier_owned, ver) = (
        client.clone(),
        query.rest_base.to_string(),
        query.target_region().to_string(),
        tier.to_string(),
        version.map(str::to_string),
    );
    let pos_dir = (query.rest_base == super::analytics::OPGG_REST_API_BASE)
        .then(|| crate::storage::global_paths().map(|p| p.opgg_positions_dir.to_path_buf()))
        .flatten();
    Some(tokio::spawn(async move {
        let fut = super::analytics::resolve_lane_champion_roster_with_base_and_dir(
            &c, &base, &lane, &reg, &tier_owned, ver.as_deref(), pos_dir.as_deref(),
        );
        tokio::time::timeout(MCP_DEPTH_TIMEOUT, fut).await.ok().flatten()
    }))
}

pub(super) async fn resolve_build_fallback(
    client: &reqwest::Client,
    query: &BuildQuery<'_>,
    ddragon_cache: &DataDragonCache,
    disk_env: Option<crate::storage::CacheEnvelope<ChampionBuild>>,
    fast_spells_tx: &mut Option<tokio::sync::oneshot::Sender<FastSpellRecommendation>>,
    target_position: Option<&str>,
    target_tier: &str,
) -> FallbackBuild {
    let queue_id = query.canonical_queue_id();
    if let Some(env) = disk_env {
        let mut stale = env.payload;
        enrich_build_with_ddragon_for_queue_with_flash_key_and_locale(
            &mut stale,
            ddragon_cache,
            query.flash_key,
            query.locale,
            Some(queue_id),
        );
        send_build_fast_spells(fast_spells_tx, query.champion_id, &stale);
        return FallbackBuild::Stale(stale);
    }
    match get_recommended_build_with_endpoint_outcome(
        client,
        query.mcp_endpoint,
        query.champion_id,
        queue_id,
        target_position,
        target_tier,
        ddragon_cache,
    )
    .await
    {
        McpBuildOutcome::Fetched(build) => FallbackBuild::Mcp(build),
        McpBuildOutcome::SyntheticFallback(build) => FallbackBuild::Synthetic(build),
    }
}
