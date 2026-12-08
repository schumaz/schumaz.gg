use super::html_extract::{
    clean_augment_description, clean_augment_description_with_context, decode_next_f_stream,
    extract_balanced_json_array, is_internal_augment_key, normalize_opgg_champion_key, round_pct,
};
use super::tooltip_clean::clean_augment_tooltip_with_context;
use crate::build_provider::ddragon::{has_raw_riot_augment_markup, strip_riot_inline_markup};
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
/// against the local CommunityDragon catalog (`DataDragonCache.arena_augments`) for `name`,
/// `rarity`, and `icon_url`, filtering out inactive/removed entries lacking `name` when the payload
/// provides localized names, falling back to `item.name` when CDragon `meta.name` is blank
/// (e.g. `id: 3176`), and prioritizing ARAM Mayhem's mode-specific `desc` / `tooltip` before
/// falling back to Arena catalog descriptions (`meta.desc`).
pub(crate) fn hydrate_mayhem_augments(
    raw_items: Vec<RawMayhemAugmentStat>,
    ddragon: &DataDragonCache,
    locale: AppLocale,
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
            let name = if !meta_name.is_empty() && !is_internal_augment_key(meta_name) {
                meta_name
            } else {
                raw_payload_name.filter(|n| !is_internal_augment_key(n))?
            };
            let from_desc = clean_augment_description_with_context(
                item.desc.as_deref().unwrap_or(""),
                locale,
                meta.ability_slot.as_deref(),
            );
            let desc = if !from_desc.is_empty() {
                from_desc
            } else {
                let from_tooltip = clean_augment_tooltip_with_context(
                    item.tooltip.as_deref().unwrap_or(""),
                    locale,
                    meta.ability_slot.as_deref(),
                );
                if !from_tooltip.is_empty() {
                    from_tooltip
                } else if has_raw_riot_augment_markup(&meta.desc) {
                    let localized = strip_riot_inline_markup(&meta.desc, Some(locale));
                    clean_augment_description(&localized)
                } else {
                    meta.desc.trim().to_string()
                }
            };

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

    champions.sort_by(|a, b| {
        let a_valid = if a.rank > 0 { 0 } else { 1 };
        let b_valid = if b.rank > 0 { 0 } else { 1 };
        a_valid
            .cmp(&b_valid)
            .then_with(|| a.rank.cmp(&b.rank))
            .then_with(|| a.tier.cmp(&b.tier))
            .then_with(|| a.name.cmp(&b.name))
    });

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
    let rsc = decode_next_f_stream(html);
    let source = if rsc.is_empty() { html } else { &rsc };

    let marker = "\"champions\":[{\"key\":";
    let marker_idx = source
        .find(marker)
        .ok_or_else(|| "ARAM Mayhem champions payload not found in HTML".to_string())?;
    let array_start = marker_idx + "\"champions\":".len();
    let array_json = extract_balanced_json_array(source, array_start)
        .ok_or_else(|| "Malformed ARAM Mayhem champions array".to_string())?;

    let raw_items: Vec<WebMayhemChampionItem> = serde_json::from_str(array_json)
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

    champions.sort_by(|a, b| {
        let a_valid = if a.rank > 0 { 0 } else { 1 };
        let b_valid = if b.rank > 0 { 0 } else { 1 };
        a_valid
            .cmp(&b_valid)
            .then_with(|| a.rank.cmp(&b.rank))
            .then_with(|| a.tier.cmp(&b.tier))
            .then_with(|| a.name.cmp(&b.name))
    });

    Ok(champions)
}

pub fn parse_aram_mayhem_augments_html_for_locale(
    html: &str,
    ddragon: &DataDragonCache,
    locale: AppLocale,
) -> Result<Vec<AramAugmentEntry>, String> {
    let rsc = decode_next_f_stream(html);
    let source = if rsc.is_empty() { html } else { &rsc };

    let mut search_from = 0usize;
    let mut matched_array: Option<&str> = None;

    while let Some(rel_idx) = source[search_from..].find("\"data\":[{\"id\":") {
        let abs_idx = search_from + rel_idx;
        let array_start = abs_idx + "\"data\":".len();
        if let Some(candidate) = extract_balanced_json_array(source, array_start)
            && candidate.contains("\"performance\":")
            && candidate.contains("\"popular\":")
        {
            matched_array = Some(candidate);
            break;
        }
        search_from = abs_idx + 8;
    }

    let array_json = matched_array
        .ok_or_else(|| "ARAM Mayhem augments payload not found in HTML".to_string())?;

    let raw_items: Vec<RawMayhemAugmentStat> = serde_json::from_str(array_json)
        .map_err(|e| format!("Failed to deserialize ARAM Mayhem augments: {}", e))?;

    Ok(hydrate_mayhem_augments(raw_items, ddragon, locale))
}

pub fn parse_aram_mayhem_augments_html(
    html: &str,
    ddragon: &DataDragonCache,
) -> Result<Vec<AramAugmentEntry>, String> {
    parse_aram_mayhem_augments_html_for_locale(html, ddragon, AppLocale::EnUs)
}
