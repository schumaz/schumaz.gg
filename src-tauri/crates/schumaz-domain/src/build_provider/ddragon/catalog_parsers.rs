use super::super::models::{ChampionProfile, RuneTreeCatalog};
use serde::Deserialize;
use std::collections::HashMap;

#[derive(Debug, Default, Deserialize)]
pub(super) struct RawDDragonImage {
    #[serde(default)]
    pub full: Option<String>,
}

#[derive(Debug, Default, Deserialize)]
pub(super) struct RawDDragonChampionSpell {
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default, rename = "cooldownBurn")]
    pub cooldown_burn: Option<String>,
    #[serde(default)]
    pub maxrank: Option<i64>,
    #[serde(default)]
    pub image: Option<RawDDragonImage>,
}

#[derive(Debug, Default, Deserialize)]
pub(super) struct RawDDragonChampionInfo {
    #[serde(default)]
    pub attack: Option<i64>,
    #[serde(default)]
    pub defense: Option<i64>,
    #[serde(default)]
    pub magic: Option<i64>,
}

#[derive(Debug, Default, Deserialize)]
pub(super) struct RawDDragonChampion {
    #[serde(default)]
    pub id: Option<String>,
    #[serde(default)]
    pub key: Option<String>,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub image: Option<RawDDragonImage>,
    #[serde(default)]
    pub spells: Option<Vec<RawDDragonChampionSpell>>,
    #[serde(default)]
    pub tags: Option<Vec<Option<String>>>,
    #[serde(default)]
    pub info: Option<RawDDragonChampionInfo>,
    #[serde(default)]
    pub partype: Option<String>,
}

#[derive(Debug, Default, Deserialize)]
pub(super) struct RawDDragonChampionsResponse {
    #[serde(default)]
    pub data: Option<HashMap<String, RawDDragonChampion>>,
}

pub(super) fn parse_all_ddragon_champion_profiles_from_raw(
    raw: &RawDDragonChampionsResponse,
) -> HashMap<i32, ChampionProfile> {
    let Some(data_map) = raw.data.as_ref() else {
        return HashMap::new();
    };

    let mut profiles = HashMap::with_capacity(data_map.len());
    for champ_data in data_map.values() {
        let Some(champ_id) = champ_data
            .key
            .as_deref()
            .and_then(|s| s.trim().parse::<i32>().ok())
        else {
            continue;
        };

        let tags = champ_data
            .tags
            .as_deref()
            .map(|arr| {
                arr.iter()
                    .filter_map(|t| t.as_deref().map(str::trim))
                    .filter(|t| !t.is_empty())
                    .map(str::to_string)
                    .collect()
            })
            .unwrap_or_default();

        let (attack, defense, magic) = match champ_data.info.as_ref() {
            Some(info) => (
                info.attack.unwrap_or(0) as i32,
                info.defense.unwrap_or(0) as i32,
                info.magic.unwrap_or(0) as i32,
            ),
            None => (0, 0, 0),
        };
        let partype = champ_data
            .partype
            .as_deref()
            .map(str::trim)
            .unwrap_or("")
            .to_string();

        profiles.insert(
            champ_id,
            ChampionProfile {
                tags,
                attack,
                defense,
                magic,
                partype,
            },
        );
    }

    profiles
}

/// Parses DataDragon `champion.json` / `championFull.json` combat profiles (`tags`, `info`, `partype`)
/// keyed by numeric champion ID.
pub fn parse_all_ddragon_champion_profiles(
    ddragon_json: &serde_json::Value,
) -> HashMap<i32, ChampionProfile> {
    let Ok(raw) = RawDDragonChampionsResponse::deserialize(ddragon_json) else {
        return HashMap::new();
    };
    parse_all_ddragon_champion_profiles_from_raw(&raw)
}

#[derive(Debug, Default, Deserialize)]
pub(super) struct RawDDragonRune {
    #[serde(default)]
    pub id: Option<i64>,
    #[serde(default)]
    pub key: Option<String>,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub icon: Option<String>,
    #[serde(default, rename = "shortDesc")]
    pub short_desc: Option<String>,
}

#[derive(Debug, Default, Deserialize)]
pub(super) struct RawDDragonRuneSlot {
    #[serde(default)]
    pub runes: Option<Vec<RawDDragonRune>>,
}

#[derive(Debug, Default, Deserialize)]
pub(super) struct RawDDragonRuneTree {
    #[serde(default)]
    pub id: Option<i64>,
    #[serde(default)]
    pub key: Option<String>,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub icon: Option<String>,
    #[serde(default)]
    pub slots: Option<Vec<RawDDragonRuneSlot>>,
}

#[derive(Debug, Default, Deserialize)]
pub(super) struct RawDDragonSummoner {
    #[serde(default)]
    pub key: Option<String>,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub image: Option<RawDDragonImage>,
    #[serde(default)]
    pub modes: Option<Vec<Option<String>>>,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub cooldown: Option<Vec<Option<f64>>>,
    #[serde(default, rename = "cooldownBurn")]
    pub cooldown_burn: Option<String>,
}

#[derive(Debug, Default, Deserialize)]
pub(super) struct RawDDragonSummonersResponse {
    #[serde(default)]
    pub data: Option<HashMap<String, RawDDragonSummoner>>,
}

pub(super) fn parse_ddragon_rune_trees_from_raw(trees: &[RawDDragonRuneTree]) -> Vec<RuneTreeCatalog> {
    let mut catalog = Vec::with_capacity(trees.len());
    for tree in trees {
        let Some(id) = tree.id.map(|n| n as i32).filter(|&id| id > 0) else {
            continue;
        };

        let key = tree
            .key
            .as_deref()
            .or(tree.name.as_deref())
            .map(str::trim)
            .unwrap_or("")
            .to_string();

        let slots = tree
            .slots
            .as_deref()
            .map(|slot_arr| {
                slot_arr
                    .iter()
                    .map(|slot| {
                        slot.runes
                            .as_deref()
                            .map(|runes| {
                                runes
                                    .iter()
                                    .filter_map(|r| r.id)
                                    .map(|n| n as i32)
                                    .filter(|&perk_id| perk_id > 0)
                                    .collect::<Vec<i32>>()
                            })
                            .unwrap_or_default()
                    })
                    .filter(|ids| !ids.is_empty())
                    .collect::<Vec<Vec<i32>>>()
            })
            .unwrap_or_default();

        catalog.push(RuneTreeCatalog { id, key, slots });
    }

    catalog
}

/// Parses DataDragon `runesReforged.json` into ordered tree slot catalogs for dynamic fallback selection.
pub fn parse_ddragon_rune_trees(runes_json: &serde_json::Value) -> Vec<RuneTreeCatalog> {
    let Ok(trees) = Vec::<RawDDragonRuneTree>::deserialize(runes_json) else {
        return Vec::new();
    };
    parse_ddragon_rune_trees_from_raw(&trees)
}

#[derive(Debug, Deserialize)]
#[serde(untagged)]
pub(super) enum RawAugmentRarity {
    Int(i64),
    Str(String),
    Other(serde::de::IgnoredAny),
}

fn deserialize_optional_object<'de, D>(
    deserializer: D,
) -> Result<Option<serde_json::Map<String, serde_json::Value>>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    Ok(match serde_json::Value::deserialize(deserializer)? {
        serde_json::Value::Object(map) => Some(map),
        _ => None,
    })
}

#[derive(Debug, Default, Deserialize)]
pub(super) struct RawCherryAugment {
    #[serde(default)] pub id: Option<i64>,
    #[serde(default, rename = "augmentNameId")] pub augment_name_id: Option<String>,
    #[serde(default, rename = "nameTRA")] pub name_tra: Option<String>,
    #[serde(default)] pub name: Option<String>,
    #[serde(default, rename = "augmentSmallIconPath")] pub augment_small_icon_path: Option<String>,
    #[serde(default, rename = "iconSmall")] pub icon_small: Option<String>,
    #[serde(default, rename = "augmentLargeIconPath")] pub augment_large_icon_path: Option<String>,
    #[serde(default, rename = "iconLarge")] pub icon_large: Option<String>,
    #[serde(default)] pub rarity: Option<RawAugmentRarity>,
    #[serde(default, rename = "summaryDescription")] pub summary_description: Option<String>,
    #[serde(default)] pub desc: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(untagged)]
pub(super) enum RawCherryAugmentsPayload {
    Array(Vec<RawCherryAugment>),
    Wrapped { #[serde(default)] augments: Option<Vec<RawCherryAugment>> },
}

#[derive(Debug, Default, Deserialize)]
pub(super) struct RawCDragonArenaAugment {
    #[serde(default)] pub id: Option<i64>,
    #[serde(default)] pub name: Option<String>,
    #[serde(default, rename = "apiName")] pub api_name: Option<String>,
    #[serde(default)] pub desc: Option<String>,
    #[serde(default)] pub tooltip: Option<String>,
    #[serde(default, rename = "iconSmall")] pub icon_small: Option<String>,
    #[serde(default, rename = "iconLarge")] pub icon_large: Option<String>,
    #[serde(default)] pub rarity: Option<RawAugmentRarity>,
    #[serde(default, rename = "dataValues", deserialize_with = "deserialize_optional_object")]
    pub data_values: Option<serde_json::Map<String, serde_json::Value>>,
    #[serde(default, deserialize_with = "deserialize_optional_object")]
    pub calculations: Option<serde_json::Map<String, serde_json::Value>>,
}

#[derive(Debug, Default, Deserialize)]
pub(super) struct RawCDragonArenaResponse {
    #[serde(default)] pub augments: Option<Vec<RawCDragonArenaAugment>>,
}
