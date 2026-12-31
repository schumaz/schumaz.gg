use super::html_extract::{is_internal_augment_key, normalize_opgg_champion_key, round_pct};
use super::meta_catalog::{MayhemAugmentMetaMap, resolve_mayhem_augment_desc};
use super::next_f_stream::{
    ArraySearch, NextFArrayResult, extract_balanced_json_array, find_next_f_json_array,
};
use crate::build_provider::models::DataDragonCache;
use crate::models::{AppLocale, AramAugmentEntry, AramChampionRank};
use serde::Deserialize;

#[derive(Debug, Deserialize)]
pub(super) struct RestAramChampionResponse {
    data: Vec<RestAramChampionItem>,
}

#[derive(Debug, Deserialize)]
struct RestAramChampionItem {
    id: i32,
    #[serde(default)]
    average_stats: Option<RestAramAverageStats>,
}

#[derive(Debug, Deserialize)]
struct RestAramAverageStats {
    #[serde(default)]
    win_rate: Option<f64>,
    #[serde(default)]
    pick_rate: Option<f64>,
    #[serde(default)]
    tier: Option<i32>,
    #[serde(default)]
    rank: Option<i32>,
    #[serde(default)]
    tier_data: Option<RestAramTierData>,
}

#[derive(Debug, Deserialize)]
struct RestAramTierData {
    #[serde(default)]
    tier: Option<i32>,
    #[serde(default)]
    rank: Option<i32>,
}

#[derive(Debug, Deserialize)]
struct WebMayhemChampionItem {
    id: i32,
    #[serde(default)]
    key: String,
    #[serde(default)]
    name: String,
    #[serde(default)]
    tier: i32,
    #[serde(default)]
    rank: i32,
}

#[derive(Debug, Clone, Deserialize)]
pub(crate) struct RawMayhemAugmentStat {
    pub id: i32,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub tier: i32,
    #[serde(default)]
    pub performance: f64,
    #[serde(default)]
    pub popular: f64,
    #[serde(default)]
    pub desc: Option<String>,
    #[serde(default)]
    pub tooltip: Option<String>,
}

fn sort_aram_champions(champions: &mut [AramChampionRank]) {
    champions.sort_by(|a, b| {
        let a_valid = if a.rank > 0 { 0 } else { 1 };
        let b_valid = if b.rank > 0 { 0 } else { 1 };
        a_valid
            .cmp(&b_valid)
            .then_with(|| a.rank.cmp(&b.rank))
            .then_with(|| a.tier.cmp(&b.tier))
            .then_with(|| a.name.cmp(&b.name))
    });
}

pub(crate) fn sort_mayhem_augments(augments: &mut [AramAugmentEntry]) {
    augments.sort_by(|a, b| {
        a.tier
            .cmp(&b.tier)
            .then_with(|| b.popular.total_cmp(&a.popular))
            .then_with(|| b.performance.total_cmp(&a.performance))
            .then_with(|| a.name.cmp(&b.name))
    });
}

/// Hydrates raw OP.GG augment statistical indicators (`id`, `name`, `tier`, `performance`, `popular`)
/// against the local CommunityDragon catalog (`DataDragonCache.arena_augments`) and optional OP.GG
/// active Mayhem metadata catalog (`meta_catalog`), filtering out inactive/removed entries lacking `name`.
pub(crate) fn hydrate_mayhem_augments_with_meta(
    raw_items: Vec<RawMayhemAugmentStat>,
    ddragon: &DataDragonCache,
    locale: AppLocale,
    meta_catalog: Option<&MayhemAugmentMetaMap>,
) -> Vec<AramAugmentEntry> {
    let payload_has_names = raw_items
        .iter()
        .any(|item| item.name.as_deref().is_some_and(|n| !n.trim().is_empty()));

    let mut augments: Vec<AramAugmentEntry> = raw_items
        .into_iter()
        .filter_map(|item| {
            let raw_payload_name = item
                .name
                .as_deref()
                .map(str::trim)
                .filter(|n| !n.is_empty());
            if payload_has_names && raw_payload_name.is_none() {
                return None;
            }

            let meta = ddragon.arena_augments.get(&item.id)?;
            let meta_name = meta.name.trim();
            let catalog_name = meta_catalog
                .and_then(|mc| mc.get(&item.id))
                .map(|m| m.name.as_str())
                .filter(|n| !n.is_empty() && !is_internal_augment_key(n));
            let name = if !meta_name.is_empty() && !is_internal_augment_key(meta_name) {
                meta_name
            } else {
                raw_payload_name
                    .filter(|n| !is_internal_augment_key(n))
                    .or(catalog_name)?
            };
            let desc = resolve_mayhem_augment_desc(
                item.id,
                item.desc.as_deref(),
                item.tooltip.as_deref(),
                &meta.desc,
                meta.ability_slot.as_deref(),
                meta_catalog,
                locale,
            );

            Some(AramAugmentEntry {
                id: item.id,
                name: name.to_string(),
                tier: item.tier,
                rarity: (meta.rarity > 0).then_some(meta.rarity),
                performance: (item.performance * 100.0).round() / 100.0,
                popular: (item.popular * 100.0).round() / 100.0,
                icon_url: meta.icon_url.clone(),
                desc,
            })
        })
        .collect();

    sort_mayhem_augments(&mut augments);
    augments
}

pub(super) fn parse_classic_aram_champions_from_resp(
    parsed: RestAramChampionResponse,
    ddragon: &DataDragonCache,
) -> Vec<AramChampionRank> {
    let mut champions: Vec<AramChampionRank> = parsed
        .data
        .into_iter()
        .filter_map(|item| {
            let stats = item.average_stats?;
            let meta = ddragon.champions.get(&item.id);
            let name = meta
                .map(|m| m.display_name.clone())
                .unwrap_or_else(|| format!("Champion {}", item.id));
            let key = meta
                .map(|m| normalize_opgg_champion_key(&m.key_name))
                .unwrap_or_else(|| item.id.to_string());
            let icon_url = meta.map(|m| m.icon_url.clone()).unwrap_or_default();
            let raw_tier = stats
                .tier_data
                .as_ref()
                .and_then(|td| td.tier)
                .or(stats.tier)
                .unwrap_or(5);
            let rank = stats
                .tier_data
                .as_ref()
                .and_then(|td| td.rank)
                .or(stats.rank)
                .unwrap_or(999);

            Some(AramChampionRank {
                id: item.id,
                key,
                name,
                icon_url,
                // OP.GG ARAM tier starts at 1 (1 = OP, 2 = Tier 1, ..., 5 = Tier 4).
                // Normalize to 0-based canonical tiers (0 = OP, 1 = Tier 1, ..., 4 = Tier 4).
                tier: raw_tier.saturating_sub(1).clamp(0, 4),
                rank,
                win_rate: stats.win_rate.map(round_pct),
                pick_rate: stats.pick_rate.map(round_pct),
            })
        })
        .collect();

    sort_aram_champions(&mut champions);
    champions
}

pub fn parse_classic_aram_champions(
    json: &serde_json::Value,
    ddragon: &DataDragonCache,
) -> Result<Vec<AramChampionRank>, String> {
    let parsed = RestAramChampionResponse::deserialize(json)
        .map_err(|e| format!("Failed to parse classic ARAM response: {}", e))?;
    Ok(parse_classic_aram_champions_from_resp(parsed, ddragon))
}

pub fn parse_aram_mayhem_champions_html(
    html: &str,
    ddragon: &DataDragonCache,
) -> Result<Vec<AramChampionRank>, String> {
    const MARKER: &str = "\"champions\":[{\"key\":";
    const ESCAPED_MARKER: &str = r#"\"champions\":[{\"key\":"#;

    let array_json = match find_next_f_json_array(
        html,
        MARKER,
        ESCAPED_MARKER,
        "champions",
        |source| {
            let Some(marker_idx) = source.find(MARKER) else {
                return ArraySearch::NotFound;
            };
            let array_start = marker_idx + "\"champions\":".len();
            match extract_balanced_json_array(source, array_start) {
                Some(slice) => ArraySearch::Found(slice),
                None => ArraySearch::Incomplete(marker_idx),
            }
        },
    ) {
        NextFArrayResult::Found(json) => json,
        NextFArrayResult::Malformed => {
            return Err("Malformed ARAM Mayhem champions array".to_string());
        }
        NextFArrayResult::NotFound => {
            return Err("ARAM Mayhem champions payload not found in HTML".to_string());
        }
    };

    let raw_items: Vec<WebMayhemChampionItem> = serde_json::from_str(&array_json)
        .map_err(|e| format!("Failed to deserialize ARAM Mayhem champions: {}", e))?;

    let mut champions: Vec<AramChampionRank> = raw_items
        .into_iter()
        .map(|item| {
            let dd_meta = ddragon.champions.get(&item.id);
            let icon_url = dd_meta.map(|m| m.icon_url.clone()).unwrap_or_default();
            let name = dd_meta
                .map(|m| m.display_name.clone())
                .filter(|n| !n.is_empty())
                .unwrap_or_else(|| {
                    if !item.name.is_empty() {
                        item.name
                    } else {
                        format!("Champion {}", item.id)
                    }
                });
            let key = dd_meta
                .map(|m| normalize_opgg_champion_key(&m.key_name))
                .filter(|k| !k.is_empty())
                .unwrap_or_else(|| normalize_opgg_champion_key(&item.key));

            AramChampionRank {
                id: item.id,
                key,
                name,
                icon_url,
                // OP.GG Mayhem tier starts at 1 (1 = OP, 2 = Tier 1, ..., 5 = Tier 4).
                // Normalize to 0-based canonical tiers (0 = OP, 1 = Tier 1, ..., 4 = Tier 4).
                tier: item.tier.saturating_sub(1).clamp(0, 4),
                rank: item.rank,
                win_rate: None,
                pick_rate: None,
            }
        })
        .collect();

    sort_aram_champions(&mut champions);
    Ok(champions)
}

pub(crate) fn parse_aram_mayhem_augments_html_with_meta(
    html: &str,
    ddragon: &DataDragonCache,
    locale: AppLocale,
    meta_catalog: Option<&MayhemAugmentMetaMap>,
) -> Result<Vec<AramAugmentEntry>, String> {
    const MARKER: &str = "\"data\":[{\"id\":";
    const ESCAPED_MARKER: &str = r#"\"data\":[{\"id\":"#;

    let array_json = match find_next_f_json_array(html, MARKER, ESCAPED_MARKER, "data", |source| {
        let mut search_from = 0usize;
        while let Some(rel_idx) = source[search_from..].find(MARKER) {
            let abs_idx = search_from + rel_idx;
            let array_start = abs_idx + "\"data\":".len();
            match extract_balanced_json_array(source, array_start) {
                Some(candidate) => {
                    if candidate.contains("\"performance\":") && candidate.contains("\"popular\":")
                    {
                        return ArraySearch::Found(candidate);
                    }
                    search_from = abs_idx + 8;
                }
                None => return ArraySearch::Incomplete(abs_idx),
            }
        }
        ArraySearch::NotFound
    }) {
        NextFArrayResult::Found(json) => json,
        NextFArrayResult::Malformed | NextFArrayResult::NotFound => {
            return Err("ARAM Mayhem augments payload not found in HTML".to_string());
        }
    };

    let raw_items: Vec<RawMayhemAugmentStat> = serde_json::from_str(&array_json)
        .map_err(|e| format!("Failed to deserialize ARAM Mayhem augments: {}", e))?;

    Ok(hydrate_mayhem_augments_with_meta(raw_items, ddragon, locale, meta_catalog))
}

pub fn parse_aram_mayhem_augments_html_for_locale(
    html: &str,
    ddragon: &DataDragonCache,
    locale: AppLocale,
) -> Result<Vec<AramAugmentEntry>, String> {
    parse_aram_mayhem_augments_html_with_meta(html, ddragon, locale, None)
}

pub fn parse_aram_mayhem_augments_html(
    html: &str,
    ddragon: &DataDragonCache,
) -> Result<Vec<AramAugmentEntry>, String> {
    parse_aram_mayhem_augments_html_for_locale(html, ddragon, AppLocale::EnUs)
}
