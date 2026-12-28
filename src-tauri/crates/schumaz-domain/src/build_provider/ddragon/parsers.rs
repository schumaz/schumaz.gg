use super::super::models::{
    ChampionAbilityMetadata, ChampionMetadata, RuneMetadata, SpellMetadata,
};
use super::catalog_parsers::{
    RawDDragonChampionsResponse, RawDDragonRuneTree, RawDDragonSummoner,
    RawDDragonSummonersResponse,
};
pub use super::item_parser::{parse_ddragon_completed_items, parse_ddragon_item_classifications};
use super::tooltip_parser::sanitize_ddragon_html;
use serde::Deserialize;
use std::collections::HashMap;

fn parse_spell_cooldown_secs(spell_data: &RawDDragonSummoner) -> Option<i32> {
    let raw = spell_data
        .cooldown
        .as_deref()
        .and_then(|arr| arr.first())
        .and_then(|v| *v)
        .or_else(|| spell_data.cooldown_burn.as_deref().and_then(|s| s.trim().parse::<f64>().ok()))?;
    (raw >= 1.0).then_some(raw.round() as i32)
}

pub(super) fn parse_ddragon_summoners_from_raw(
    raw: &RawDDragonSummonersResponse,
    version: &str,
) -> Result<HashMap<i32, SpellMetadata>, String> {
    let data_map = raw
        .data
        .as_ref()
        .ok_or_else(|| "Missing 'data' object in DataDragon summoner.json".to_string())?;

    let mut map = HashMap::with_capacity(data_map.len());
    for (fallback_id, spell_data) in data_map {
        let Ok(spell_id) = spell_data.key.as_deref().unwrap_or("").parse::<i32>() else {
            continue;
        };
        let name = spell_data.name.as_deref().unwrap_or(fallback_id);
        let image_full = spell_data
            .image
            .as_ref()
            .and_then(|img| img.full.as_deref())
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .unwrap_or_else(|| format!("{fallback_id}.png"));
        let modes = spell_data
            .modes
            .as_deref()
            .map(|arr| {
                arr.iter()
                    .filter_map(|m| m.as_deref().map(str::trim))
                    .filter(|m| !m.is_empty())
                    .map(str::to_ascii_uppercase)
                    .collect()
            })
            .unwrap_or_default();
        let description = spell_data
            .description
            .as_deref()
            .map(sanitize_ddragon_html)
            .unwrap_or_default();
        let cooldown_secs = parse_spell_cooldown_secs(spell_data);

        map.insert(
            spell_id,
            SpellMetadata {
                id: spell_id,
                name: name.to_string(),
                icon_url: format!("https://ddragon.leagueoflegends.com/cdn/{version}/img/spell/{image_full}"),
                modes,
                description,
                cooldown_secs,
            },
        );
    }
    Ok(map)
}

/// Parses DataDragon `{locale}/summoner.json` into a lookup map keyed by numeric spell ID.
pub fn parse_ddragon_summoners(
    summoners_json: &serde_json::Value,
    version: &str,
) -> Result<HashMap<i32, SpellMetadata>, String> {
    let raw = RawDDragonSummonersResponse::deserialize(summoners_json)
        .map_err(|_| "Missing 'data' object in DataDragon summoner.json".to_string())?;
    parse_ddragon_summoners_from_raw(&raw, version)
}

/// Parses the latest DataDragon version string from `/api/versions.json`.
pub fn parse_latest_ddragon_version(versions_json: &serde_json::Value) -> Result<String, String> {
    versions_json
        .as_array()
        .and_then(|arr| arr.first())
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .ok_or_else(|| "Failed to extract latest version from versions array".to_string())
}

pub(super) fn parse_all_ddragon_champions_from_raw(
    raw: &RawDDragonChampionsResponse,
    version: &str,
) -> Result<HashMap<i32, ChampionMetadata>, String> {
    let data_map = raw
        .data
        .as_ref()
        .ok_or_else(|| "Missing 'data' object in DataDragon payload".to_string())?;

    let mut map = HashMap::with_capacity(data_map.len());
    for champ_data in data_map.values() {
        let Some(champ_id) = champ_data
            .key
            .as_deref()
            .and_then(|k| k.parse::<i32>().ok())
        else {
            continue;
        };
        let id_str = champ_data.id.as_deref().unwrap_or("");
        let display_name = champ_data.name.as_deref().unwrap_or(id_str);
        let image_full = champ_data
            .image
            .as_ref()
            .and_then(|img| img.full.as_deref())
            .unwrap_or("");
        let icon_url = format!(
            "https://ddragon.leagueoflegends.com/cdn/{version}/img/champion/{image_full}"
        );
        map.insert(
            champ_id,
            ChampionMetadata {
                champion_id: champ_id,
                key_name: id_str.to_string(),
                display_name: display_name.to_string(),
                icon_url,
            },
        );
    }

    Ok(map)
}

/// Parses all champions from `champion.json` into an O(1) lookup map.
pub fn parse_all_ddragon_champions(
    ddragon_json: &serde_json::Value,
    version: &str,
) -> Result<HashMap<i32, ChampionMetadata>, String> {
    let raw = RawDDragonChampionsResponse::deserialize(ddragon_json)
        .map_err(|_| "Missing 'data' object in DataDragon payload".to_string())?;
    parse_all_ddragon_champions_from_raw(&raw, version)
}

pub(super) fn parse_ddragon_runes_from_raw(
    rune_trees: &[RawDDragonRuneTree],
) -> HashMap<i32, RuneMetadata> {
    let mut map = HashMap::new();
    for tree in rune_trees {
        if let Some(tree_id) = tree.id.map(|id| id as i32) {
            let key = tree.key.as_deref().unwrap_or("").to_string();
            let name = tree.name.as_deref().unwrap_or(&key).to_string();
            let icon = tree.icon.as_deref().unwrap_or("");
            map.insert(tree_id, RuneMetadata {
                id: tree_id, key, name,
                icon_url: format!("https://ddragon.leagueoflegends.com/cdn/img/{icon}"),
                short_desc: String::new(),
            });
        }
        for slot in tree.slots.as_deref().unwrap_or_default() {
            for rune in slot.runes.as_deref().unwrap_or_default() {
                if let Some(rune_id) = rune.id.map(|id| id as i32) {
                    let key = rune.key.as_deref().unwrap_or("").to_string();
                    let name = rune.name.as_deref().unwrap_or(&key).to_string();
                    let icon = rune.icon.as_deref().unwrap_or("");
                    let short_desc = rune.short_desc.as_deref().map(sanitize_ddragon_html).unwrap_or_default();
                    map.insert(rune_id, RuneMetadata {
                        id: rune_id, key, name,
                        icon_url: format!("https://ddragon.leagueoflegends.com/cdn/img/{icon}"),
                        short_desc,
                    });
                }
            }
        }
    }
    map
}

pub fn parse_ddragon_runes(
    runes_json: &serde_json::Value,
) -> Result<HashMap<i32, RuneMetadata>, String> {
    let trees = Vec::<RawDDragonRuneTree>::deserialize(runes_json)
        .map_err(|_| "Expected array for runesReforged.json".to_string())?;
    Ok(parse_ddragon_runes_from_raw(&trees))
}

pub(super) fn parse_all_ddragon_champion_abilities_from_raw(
    raw: &RawDDragonChampionsResponse,
    version: &str,
) -> HashMap<i32, Vec<ChampionAbilityMetadata>> {
    let Some(data_map) = raw.data.as_ref() else {
        return HashMap::new();
    };

    let slot_keys = ["Q", "W", "E", "R"];
    let mut map = HashMap::with_capacity(data_map.len());

    for champ_data in data_map.values() {
        let Some(champ_id) = champ_data
            .key
            .as_deref()
            .and_then(|s| s.parse::<i32>().ok())
        else {
            continue;
        };
        let Some(spells) = champ_data.spells.as_deref() else {
            continue;
        };

        let mut abilities = Vec::with_capacity(4);
        for (&slot_key, spell) in slot_keys.iter().zip(spells.iter()) {
            let sanitized_name = sanitize_ddragon_html(spell.name.as_deref().unwrap_or(""));
            let name = if sanitized_name.is_empty() {
                slot_key.to_string()
            } else {
                sanitized_name
            };
            let icon_url = spell
                .image
                .as_ref()
                .and_then(|img| img.full.as_deref())
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(|img| format!("https://ddragon.leagueoflegends.com/cdn/{version}/img/spell/{img}"))
                .unwrap_or_default();
            let description = spell
                .description
                .as_deref()
                .map(sanitize_ddragon_html)
                .unwrap_or_default();
            let cooldown_burn = spell
                .cooldown_burn
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty() && *s != "0")
                .unwrap_or("")
                .to_string();
            let max_rank = spell
                .maxrank
                .map(|n| n as i32)
                .filter(|&n| n > 0)
                .unwrap_or_else(|| if slot_key == "R" { 3 } else { 5 });

            abilities.push(ChampionAbilityMetadata {
                key: slot_key.to_string(),
                name,
                icon_url,
                description,
                cooldown_burn,
                max_rank,
            });
        }

        if !abilities.is_empty() {
            map.insert(champ_id, abilities);
        }
    }

    map
}

/// Parses active `Q/W/E/R` spell metadata for every champion from DataDragon `championFull.json`.
pub fn parse_all_ddragon_champion_abilities(
    ddragon_json: &serde_json::Value,
    version: &str,
) -> HashMap<i32, Vec<ChampionAbilityMetadata>> {
    let Ok(raw) = RawDDragonChampionsResponse::deserialize(ddragon_json) else {
        return HashMap::new();
    };
    parse_all_ddragon_champion_abilities_from_raw(&raw, version)
}

/// Parses DataDragon `champion.json` to find champion metadata by numeric ID.
pub fn parse_ddragon_champion_by_id(
    ddragon_json: &serde_json::Value,
    version: &str,
    target_champ_id: i32,
) -> Result<ChampionMetadata, String> {
    let champions = parse_all_ddragon_champions(ddragon_json, version)?;
    champions.get(&target_champ_id).cloned().ok_or_else(|| {
        format!(
            "Champion ID {} not found in DataDragon data",
            target_champ_id
        )
    })
}
