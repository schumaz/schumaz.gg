use super::super::aram::normalize_opgg_champion_key;
use super::super::positions::{ChampionPositionsMap, OpggPositionInfo};
use crate::build_provider::models::DataDragonCache;
use crate::models::{RankedChampionEntry, RankedLane};
use serde::Deserialize;

fn round_pct(val: f64) -> f64 {
    let pct = if val <= 1.0 { val * 100.0 } else { val };
    (pct * 10.0).round() / 10.0
}

fn normalize_raw_pct(val: Option<f64>) -> f64 {
    match val {
        Some(v) if v.is_finite() => {
            if v <= 1.0 {
                v * 100.0
            } else {
                v
            }
        }
        _ => -1.0,
    }
}

pub fn parse_ranked_lane(raw: &str) -> Option<RankedLane> {
    match raw.trim().to_uppercase().as_str() {
        "TOP" => Some(RankedLane::Top),
        "JUNGLE" | "JNG" => Some(RankedLane::Jungle),
        "MID" | "MIDDLE" => Some(RankedLane::Mid),
        "ADC" | "BOTTOM" | "BOT" => Some(RankedLane::Adc),
        "SUPPORT" | "SUPP" | "UTILITY" => Some(RankedLane::Support),
        _ => None,
    }
}

fn lane_sort_order(lane: RankedLane) -> u8 {
    match lane {
        RankedLane::Top => 0,
        RankedLane::Jungle => 1,
        RankedLane::Mid => 2,
        RankedLane::Adc => 3,
        RankedLane::Support => 4,
    }
}

#[derive(Debug, Deserialize)]
pub(super) struct RestRankedResponse {
    #[serde(default)]
    pub(super) data: Vec<RestRankedChampionItem>,
    #[serde(default)]
    pub(super) meta: Option<RestRankedMeta>,
}

#[derive(Debug, Deserialize)]
pub(super) struct RestRankedMeta {
    #[serde(default)]
    version: Option<String>,
    #[serde(default)]
    match_count: Option<u64>,
}

#[derive(Debug, Deserialize)]
pub(super) struct RestRankedChampionItem {
    id: i32,
    #[serde(default)]
    average_stats: Option<RestRankedTierFallbackStats>,
    #[serde(default)]
    positions: Vec<RestRankedPositionItem>,
}

#[derive(Debug, Deserialize)]
struct RestRankedTierFallbackStats {
    #[serde(default)]
    tier: Option<i32>,
    #[serde(default)]
    play: Option<u64>,
}

#[derive(Debug, Deserialize)]
struct RestRankedPositionItem {
    name: String,
    #[serde(default)]
    stats: Option<RestRankedPositionStats>,
}

#[derive(Debug, Deserialize)]
struct RestRankedPositionStats {
    #[serde(default)]
    play: Option<u64>,
    #[serde(default)]
    win_rate: Option<f64>,
    #[serde(default)]
    pick_rate: Option<f64>,
    #[serde(default)]
    ban_rate: Option<f64>,
    #[serde(default)]
    role_rate: Option<f64>,
    #[serde(default)]
    tier_data: Option<RestRankedTierData>,
}

#[derive(Debug, Deserialize)]
struct RestRankedTierData {
    #[serde(default)]
    tier: Option<i32>,
    #[serde(default)]
    rank: Option<i32>,
}

struct ParsedEntryWithPrecision {
    entry: RankedChampionEntry,
    raw_win_rate: f64,
    raw_pick_rate: f64,
}

pub(super) fn extract_positions_map_from_ranked_resp(
    resp: &RestRankedResponse,
) -> ChampionPositionsMap {
    let mut map = ChampionPositionsMap::new();
    for champ in &resp.data {
        let positions = champ
            .positions
            .iter()
            .map(|pos| {
                let stats = pos.stats.as_ref();
                OpggPositionInfo {
                    name: pos.name.clone(),
                    play: stats.and_then(|s| s.play).unwrap_or(0),
                    role_rate: stats.and_then(|s| s.role_rate).unwrap_or(0.0),
                }
            })
            .collect();
        map.insert(champ.id, positions);
    }
    map
}

pub(super) fn parse_ranked_tier_list_from_resp(
    parsed: &RestRankedResponse,
    ddragon: &DataDragonCache,
) -> Vec<RankedChampionEntry> {
    let mut items: Vec<ParsedEntryWithPrecision> = Vec::new();

    for champ in &parsed.data {
        let dd_meta = ddragon.champions.get(&champ.id);
        let name = dd_meta
            .map(|m| m.display_name.clone())
            .unwrap_or_else(|| format!("Champion {}", champ.id));
        let key = dd_meta
            .map(|m| normalize_opgg_champion_key(&m.key_name))
            .unwrap_or_else(|| champ.id.to_string());
        let icon_url = dd_meta.map(|m| m.icon_url.clone()).unwrap_or_default();
        let fallback_tier = champ.average_stats.as_ref().and_then(|s| s.tier);

        for pos in &champ.positions {
            let Some(lane) = parse_ranked_lane(&pos.name) else {
                continue;
            };
            let Some(stats) = &pos.stats else {
                continue;
            };

            let raw_tier = stats
                .tier_data
                .as_ref()
                .and_then(|td| td.tier)
                .or(fallback_tier)
                .unwrap_or(5);
            // OP.GG ranked tier starts at 1 (1 = OP, 2 = Tier 1, ..., 5 = Tier 4).
            // Normalize to 0-based canonical tiers (0 = OP, 1 = Tier 1, ..., 4 = Tier 4).
            let normalized_tier = raw_tier.saturating_sub(1).clamp(0, 4);
            let rank = stats
                .tier_data
                .as_ref()
                .and_then(|td| td.rank)
                .unwrap_or(999);

            let raw_win_rate = normalize_raw_pct(stats.win_rate);
            let raw_pick_rate = normalize_raw_pct(stats.pick_rate);

            items.push(ParsedEntryWithPrecision {
                entry: RankedChampionEntry {
                    id: champ.id,
                    key: key.clone(),
                    name: name.clone(),
                    icon_url: icon_url.clone(),
                    lane,
                    tier: normalized_tier,
                    rank,
                    overall_rank: 0,
                    win_rate: stats.win_rate.map(round_pct),
                    pick_rate: stats.pick_rate.map(round_pct),
                    ban_rate: stats.ban_rate.map(round_pct),
                    role_rate: stats.role_rate.map(round_pct),
                },
                raw_win_rate,
                raw_pick_rate,
            });
        }
    }

    // Global cross-lane OP ranking (matches OP.GG's "All Roles" tier list ordering).
    items.sort_by(|a, b| {
        let a_valid_rank = if a.entry.rank > 0 { 0 } else { 1 };
        let b_valid_rank = if b.entry.rank > 0 { 0 } else { 1 };
        a.entry
            .tier
            .cmp(&b.entry.tier)
            .then_with(|| b.raw_win_rate.total_cmp(&a.raw_win_rate))
            .then_with(|| b.raw_pick_rate.total_cmp(&a.raw_pick_rate))
            .then_with(|| a_valid_rank.cmp(&b_valid_rank))
            .then_with(|| a.entry.rank.cmp(&b.entry.rank))
            .then_with(|| a.entry.name.cmp(&b.entry.name))
            .then_with(|| lane_sort_order(a.entry.lane).cmp(&lane_sort_order(b.entry.lane)))
    });

    items
        .into_iter()
        .enumerate()
        .map(|(idx, mut item)| {
            item.entry.overall_rank = (idx + 1) as i32;
            item.entry
        })
        .collect()
}

pub fn parse_ranked_tier_list(
    json: &serde_json::Value,
    ddragon: &DataDragonCache,
) -> Result<Vec<RankedChampionEntry>, String> {
    let parsed = RestRankedResponse::deserialize(json)
        .map_err(|e| format!("Failed to parse ranked tier list response: {}", e))?;
    Ok(parse_ranked_tier_list_from_resp(&parsed, ddragon))
}

pub(super) fn extract_ranked_meta_from_resp(
    resp: &RestRankedResponse,
) -> (Option<String>, Option<u64>) {
    let version = resp
        .meta
        .as_ref()
        .and_then(|m| m.version.clone())
        .filter(|v| !v.trim().is_empty());
    let match_count = resp.meta.as_ref().and_then(|m| m.match_count).or_else(|| {
        resp.data
            .iter()
            .filter_map(|c| c.average_stats.as_ref().and_then(|s| s.play))
            .max()
    });
    (version, match_count)
}

fn ranked_lane_to_opgg_position(lane: RankedLane) -> &'static str {
    match lane {
        RankedLane::Top => "top",
        RankedLane::Jungle => "jungle",
        RankedLane::Mid => "mid",
        RankedLane::Adc => "adc",
        RankedLane::Support => "support",
    }
}

fn infer_probe_lane_from_ddragon(ddragon: &DataDragonCache, champion_id: i32) -> &'static str {
    match ddragon
        .champion_profiles
        .get(&champion_id)
        .and_then(|p| p.tags.first())
        .map(String::as_str)
    {
        Some("Marksman") => "adc",
        Some("Support") => "support",
        Some("Fighter" | "Tank") => "top",
        _ => "mid",
    }
}

/// Derives a deterministic `(champion_id, opgg_position)` target for the 48h patch-age trend probe
/// from the live ranked response, falling back to a cached tier list or the DataDragon catalog
/// without relying on any hardcoded champion ID.
pub(super) fn select_trend_probe_target(
    live_resp: &RestRankedResponse,
    cached_champions: Option<&[RankedChampionEntry]>,
    ddragon: &DataDragonCache,
) -> Option<(i32, &'static str)> {
    let live_lane = live_resp
        .data
        .iter()
        .filter(|c| c.id > 0)
        .flat_map(|c| {
            let avg_play = c.average_stats.as_ref().and_then(|s| s.play);
            c.positions.iter().filter_map(move |pos| {
                let lane = parse_ranked_lane(&pos.name)?;
                let stats = pos.stats.as_ref();
                let play = stats.and_then(|s| s.play).or(avg_play).unwrap_or(0);
                let pick = normalize_raw_pct(stats.and_then(|s| s.pick_rate));
                let role = normalize_raw_pct(stats.and_then(|s| s.role_rate));
                Some((c.id, lane, play, pick, role))
            })
        })
        .min_by(|a, b| {
            b.2.cmp(&a.2)
                .then_with(|| b.3.total_cmp(&a.3))
                .then_with(|| b.4.total_cmp(&a.4))
                .then_with(|| a.0.cmp(&b.0))
                .then_with(|| lane_sort_order(a.1).cmp(&lane_sort_order(b.1)))
        });
    if let Some((champ_id, lane, _, _, _)) = live_lane {
        return Some((champ_id, ranked_lane_to_opgg_position(lane)));
    }

    if let Some(champ) = live_resp.data.iter().filter(|c| c.id > 0).min_by(|a, b| {
        let a_play = a.average_stats.as_ref().and_then(|s| s.play).unwrap_or(0);
        let b_play = b.average_stats.as_ref().and_then(|s| s.play).unwrap_or(0);
        b_play.cmp(&a_play).then_with(|| a.id.cmp(&b.id))
    }) {
        return Some((champ.id, infer_probe_lane_from_ddragon(ddragon, champ.id)));
    }

    if let Some(entry) = cached_champions
        .unwrap_or(&[])
        .iter()
        .filter(|e| e.id > 0)
        .min_by(|a, b| {
            let a_pick = a.pick_rate.filter(|v| v.is_finite()).unwrap_or(-1.0);
            let b_pick = b.pick_rate.filter(|v| v.is_finite()).unwrap_or(-1.0);
            let a_ord = if a.overall_rank > 0 { a.overall_rank } else { i32::MAX };
            let b_ord = if b.overall_rank > 0 { b.overall_rank } else { i32::MAX };
            b_pick
                .total_cmp(&a_pick)
                .then_with(|| a_ord.cmp(&b_ord))
                .then_with(|| a.tier.cmp(&b.tier))
                .then_with(|| a.id.cmp(&b.id))
                .then_with(|| lane_sort_order(a.lane).cmp(&lane_sort_order(b.lane)))
        })
    {
        return Some((entry.id, ranked_lane_to_opgg_position(entry.lane)));
    }

    ddragon
        .champions
        .keys()
        .copied()
        .filter(|&id| id > 0)
        .min()
        .map(|id| (id, infer_probe_lane_from_ddragon(ddragon, id)))
}
