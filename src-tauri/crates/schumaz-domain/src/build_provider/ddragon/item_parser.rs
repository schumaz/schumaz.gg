use super::super::items::{
    ARENA_ANVIL_ID_RANGE, ARENA_PRISMATIC_GOLD, ARENA_PRISMATIC_ID_RANGE, is_tear_completed_item,
};
use super::super::models::ItemClassificationCache;
use serde::Deserialize;
use std::collections::{HashMap, HashSet};

fn deserialize_non_empty_array<'de, D>(deserializer: D) -> Result<bool, D::Error>
where
    D: serde::Deserializer<'de>,
{
    struct NonEmptySeqVisitor;
    impl<'de> serde::de::Visitor<'de> for NonEmptySeqVisitor {
        type Value = bool;
        fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
            f.write_str("a JSON array or null")
        }
        fn visit_unit<E>(self) -> Result<bool, E> { Ok(false) }
        fn visit_none<E>(self) -> Result<bool, E> { Ok(false) }
        fn visit_seq<A: serde::de::SeqAccess<'de>>(self, mut seq: A) -> Result<bool, A::Error> {
            let mut has_any = false;
            while seq.next_element::<serde::de::IgnoredAny>()?.is_some() {
                has_any = true;
            }
            Ok(has_any)
        }
    }
    deserializer.deserialize_any(NonEmptySeqVisitor)
}

#[derive(Debug, Default, Deserialize)]
pub(super) struct RawDDragonItemGold {
    #[serde(default)]
    pub total: Option<i64>,
    #[serde(default)]
    pub purchasable: Option<bool>,
}

#[derive(Debug, Default, Deserialize)]
pub(super) struct RawDDragonItemMaps {
    #[serde(default, rename = "11")]
    pub map11: Option<bool>,
    #[serde(default, rename = "12")]
    pub map12: Option<bool>,
    #[serde(default, rename = "30")]
    pub map30: Option<bool>,
}

#[derive(Debug, Default, Deserialize)]
pub(super) struct RawDDragonItemStats {
    #[serde(default, rename = "FlatPhysicalDamageMod")]
    pub flat_physical_damage_mod: Option<f64>,
    #[serde(default, rename = "FlatMagicDamageMod")]
    pub flat_magic_damage_mod: Option<f64>,
    #[serde(default, rename = "FlatCritChanceMod")]
    pub flat_crit_chance_mod: Option<f64>,
    #[serde(default, rename = "PercentAttackSpeedMod")]
    pub percent_attack_speed_mod: Option<f64>,
}

#[derive(Debug, Default, Deserialize)]
pub(super) struct RawDDragonItem {
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub plaintext: Option<String>,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub gold: Option<RawDDragonItemGold>,
    #[serde(default)]
    pub maps: Option<RawDDragonItemMaps>,
    #[serde(default)]
    pub stats: Option<RawDDragonItemStats>,
    #[serde(default)]
    pub tags: Option<Vec<Option<String>>>,
    #[serde(default, rename = "into", deserialize_with = "deserialize_non_empty_array")]
    pub has_into: bool,
    #[serde(default, rename = "inStore")]
    pub in_store: Option<bool>,
    #[serde(default, rename = "specialRecipe")]
    pub special_recipe: Option<i64>,
    #[serde(default, rename = "hideFromAll")]
    pub hide_from_all: Option<bool>,
    #[serde(default, rename = "requiredChampion")]
    pub required_champion: Option<String>,
    #[serde(default, rename = "requiredAlly")]
    pub required_ally: Option<String>,
}

#[derive(Debug, Default, Deserialize)]
pub(super) struct RawDDragonItemsResponse {
    #[serde(default)]
    pub data: Option<HashMap<String, RawDDragonItem>>,
}

pub(super) fn parse_ddragon_item_classifications_from_raw(
    raw: &RawDDragonItemsResponse,
) -> ItemClassificationCache {
    let mut boots = HashSet::new();
    let mut components = HashSet::new();
    let mut completed = HashSet::new();
    let mut evolved_fallbacks = HashMap::new();
    let mut item_tags = HashMap::new();
    let mut arena_prismatics = HashSet::new();
    let mut map30_items = HashSet::new();
    let mut arena_consumables = HashSet::new();
    let mut map11_items = HashSet::new();
    let mut map12_items = HashSet::new();
    let mut starters = HashSet::new();
    let mut consumables = HashSet::new();
    let mut item_gold = HashMap::new();

    // Default static fallbacks for Tear of the Goddess upgrades (SR/ARAM + Arena Map 30):
    evolved_fallbacks.insert(3042, 3004); // Muramana -> Manamune
    evolved_fallbacks.insert(3040, 3003); // Seraph's Embrace -> Archangel's Staff
    evolved_fallbacks.insert(3121, 3119); // Fimbulwinter -> Winter's Approach
    evolved_fallbacks.insert(2530, 2526); // Diadem of Songs -> Whispering Circlet
    evolved_fallbacks.insert(223042, 223004); // Arena Muramana -> Arena Manamune
    evolved_fallbacks.insert(223040, 223003); // Arena Seraph's Embrace -> Arena Archangel's Staff
    evolved_fallbacks.insert(223121, 223119); // Arena Fimbulwinter -> Arena Winter's Approach
    evolved_fallbacks.insert(222530, 222526); // Arena Diadem of Songs -> Arena Whispering Circlet

    let Some(data) = raw.data.as_ref() else {
        return ItemClassificationCache {
            boots, components, completed, evolved_fallbacks, item_tags, arena_prismatics,
            map30_items, arena_consumables, map11_items, map12_items, starters, consumables, item_gold,
        };
    };

    // Pass 1: collect Map 30 enabled items first so specialRecipe validation can guard against
    // Riot's DataDragon bug where Map 30 evolutions (e.g. 223121) reference an SR base ID (3119).
    for (id_str, item_val) in data {
        if let Ok(id) = id_str.parse::<i32>()
            && item_val.maps.as_ref().and_then(|m| m.map30).unwrap_or(false)
        {
            map30_items.insert(id);
        }
    }

    // Pass 2: classify every item safely for both SR/ARAM and Arena (Map 30).
    for (id_str, item_val) in data {
        let Ok(id) = id_str.parse::<i32>() else {
            continue;
        };

        let has_into = item_val.has_into;
        let gold = item_val.gold.as_ref().and_then(|g| g.total).unwrap_or(0);
        let purchasable = item_val.gold.as_ref().and_then(|g| g.purchasable).unwrap_or(true);
        let tags: Vec<&str> = item_val
            .tags
            .as_deref()
            .map(|arr| arr.iter().filter_map(|x| x.as_deref()).collect())
            .unwrap_or_default();
        let mut string_tags: Vec<String> = tags.iter().map(|s| (*s).to_string()).collect();

        // Supplement missing offensive tags from numeric `stats` so newly added Riot items
        // are still classified accurately for AD/AP archetype and damage inference.
        if let Some(ref stats) = item_val.stats {
            for (stat_val, tag_name) in [
                (stats.flat_physical_damage_mod, "Damage"),
                (stats.flat_magic_damage_mod, "SpellDamage"),
                (stats.flat_crit_chance_mod, "CriticalStrike"),
                (stats.percent_attack_speed_mod, "AttackSpeed"),
            ] {
                if stat_val.is_some_and(|val| val > 0.0) && !string_tags.iter().any(|t| t == tag_name) {
                    string_tags.push(tag_name.to_string());
                }
            }
        }
        item_tags.insert(id, string_tags);

        let in_store = item_val.in_store.unwrap_or(true);
        let special_recipe = item_val.special_recipe.map(|v| v as i32);

        // Unpurchasable Map 30 items without a specialRecipe (e.g. `220012` Shardholder, quest items)
        // cannot be purchased in the Arena shop and must be excluded from recommended legendaries.
        let is_unpurchasable_map30_non_evolved =
            map30_items.contains(&id) && (!in_store || !purchasable) && special_recipe.is_none();
        let is_consumable = tags.contains(&"Consumable")
            || ARENA_ANVIL_ID_RANGE.contains(&id)
            || is_unpurchasable_map30_non_evolved;
        if is_consumable {
            arena_consumables.insert(id);
        }

        // All 46 real Arena Prismatics are `44xxxx` costing exactly `2750g`.
        // Crucially, `447111` (Overlord's Bloodmail) costs `2500g` and MUST remain a purchasable legendary.
        let is_prismatic = ARENA_PRISMATIC_ID_RANGE.contains(&id) && gold == ARENA_PRISMATIC_GOLD;
        if is_prismatic {
            arena_prismatics.insert(id);
        }

        if !in_store && let Some(base_id) = special_recipe {
            if map30_items.contains(&id) && !map30_items.contains(&base_id) {
                let map30_candidate = 220_000 + base_id;
                if map30_items.contains(&map30_candidate) {
                    evolved_fallbacks.insert(id, map30_candidate);
                }
                // Never overwrite a Map 30 item's fallback with an invalid non-Map-30 ID (e.g. 3119).
            } else {
                evolved_fallbacks.insert(id, base_id);
            }
        }

        let is_tear_completed = is_tear_completed_item(id);
        let hide_from_all = item_val.hide_from_all.unwrap_or(false);
        let has_req_champ = item_val.required_champion.as_deref().is_some_and(|s| !s.trim().is_empty());
        let has_req_ally = item_val.required_ally.as_deref().is_some_and(|s| !s.trim().is_empty());
        let is_trinket = tags.contains(&"Trinket");
        let is_shop_standard = in_store
            && purchasable
            && !hide_from_all
            && !has_req_champ
            && !has_req_ally
            && special_recipe.is_none()
            && !is_trinket
            && id < 200_000;
        let map11_enabled = item_val.maps.as_ref().and_then(|m| m.map11).unwrap_or(false);
        let map12_enabled = item_val.maps.as_ref().and_then(|m| m.map12).unwrap_or(false);

        if is_shop_standard {
            if map11_enabled {
                map11_items.insert(id);
            }
            if map12_enabled {
                map12_items.insert(id);
            }
        }

        if tags.contains(&"Consumable") && !ARENA_ANVIL_ID_RANGE.contains(&id) && is_shop_standard {
            consumables.insert(id);
            starters.insert(id);
        }

        if is_shop_standard
            && !tags.contains(&"Boots")
            && !is_consumable
            && (((tags.contains(&"Lane") || tags.contains(&"Jungle") || tags.contains(&"GoldPer"))
                && (1..=600).contains(&gold))
                || (map12_enabled && !map11_enabled && !has_into && (700..=1100).contains(&gold)))
        {
            starters.insert(id);
        }

        item_gold.insert(id, gold.max(0) as i32);

        if tags.contains(&"Boots") {
            boots.insert(id);
        }
        if has_into && !tags.contains(&"Boots") && !is_tear_completed && !is_consumable {
            components.insert(id);
        }
        if (!has_into || is_tear_completed)
            && gold >= 1600
            && !tags.contains(&"Boots")
            && !is_consumable
            && !is_prismatic
        {
            completed.insert(id);
        }
    }

    ItemClassificationCache {
        boots, components, completed, evolved_fallbacks, item_tags, arena_prismatics,
        map30_items, arena_consumables, map11_items, map12_items, starters, consumables, item_gold,
    }
}

/// Parses DataDragon `item.json` into dynamic classifications (boots, components, completed items,
/// Map 30 items, Arena Prismatics `44xxxx` at `2750g`, and Arena anvils/consumables).
pub fn parse_ddragon_item_classifications(
    items_json: &serde_json::Value,
) -> ItemClassificationCache {
    let raw = RawDDragonItemsResponse::deserialize(items_json).unwrap_or_default();
    parse_ddragon_item_classifications_from_raw(&raw)
}

/// Parses DataDragon `item.json` to identify completed legendary/mythic items by delegating
/// to `parse_ddragon_item_classifications` as the single source of truth.
pub fn parse_ddragon_completed_items(items_json: &serde_json::Value) -> HashSet<i32> {
    parse_ddragon_item_classifications(items_json).completed
}
