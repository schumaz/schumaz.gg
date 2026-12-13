use super::*;
use crate::models::{ChampionMetadata, RankedLane};
use std::collections::HashMap;

fn test_ddragon() -> DataDragonCache {
    let mut champions = HashMap::new();
    champions.insert(
        103,
        ChampionMetadata {
            champion_id: 103,
            key_name: "Ahri".to_string(),
            display_name: "Ahri".to_string(),
            icon_url: "https://ddragon.example/Ahri.png".to_string(),
        },
    );
    champions.insert(
        245,
        ChampionMetadata {
            champion_id: 245,
            key_name: "Ekko".to_string(),
            display_name: "Ekko".to_string(),
            icon_url: "https://ddragon.example/Ekko.png".to_string(),
        },
    );
    champions.insert(
        86,
        ChampionMetadata {
            champion_id: 86,
            key_name: "Garen".to_string(),
            display_name: "Garen".to_string(),
            icon_url: "https://ddragon.example/Garen.png".to_string(),
        },
    );
    DataDragonCache {
        version: "16.22.1".to_string(),
        champions,
        runes: HashMap::new(),
        spells: HashMap::new(),
        ..Default::default()
    }
}

#[test]
fn test_parse_ranked_tier_list_normalizes_tiers_and_assigns_cross_lane_overall_rank() {
    let json = serde_json::json!({
        "data": [
            {
                "id": 103,
                "positions": [
                    {
                        "name": "MID",
                        "stats": {
                            "win_rate": 0.512,
                            "pick_rate": 0.115,
                            "ban_rate": 0.036,
                            "role_rate": 0.94,
                            "tier_data": { "tier": 1, "rank": 1 }
                        }
                    }
                ]
            },
            {
                "id": 245,
                "positions": [
                    {
                        "name": "MID",
                        "stats": {
                            "win_rate": 0.522,
                            "pick_rate": 0.053,
                            "ban_rate": 0.034,
                            "role_rate": 0.45,
                            "tier_data": { "tier": 2, "rank": 4 }
                        }
                    },
                    {
                        "name": "JUNGLE",
                        "stats": {
                            "win_rate": 0.508,
                            "pick_rate": 0.061,
                            "ban_rate": 0.034,
                            "role_rate": 0.55,
                            "tier_data": { "tier": 3, "rank": 12 }
                        }
                    }
                ]
            },
            {
                "id": 86,
                "positions": [
                    {
                        "name": "TOP",
                        "stats": {
                            "win_rate": 0.507,
                            "pick_rate": 0.066,
                            "ban_rate": 0.044,
                            "role_rate": 0.89,
                            "tier_data": { "tier": 1, "rank": 3 }
                        }
                    }
                ]
            }
        ]
    });

    let list = parse_ranked_tier_list(&json, &test_ddragon()).unwrap();
    assert_eq!(list.len(), 4);

    assert_eq!(list[0].lane, RankedLane::Mid);
    assert_eq!(list[0].name, "Ahri");
    assert_eq!(list[0].tier, 0);
    assert_eq!(list[0].rank, 1);
    assert_eq!(list[0].overall_rank, 1);
    assert_eq!(list[0].pick_rate, Some(11.5));
    assert_eq!(list[0].ban_rate, Some(3.6));

    assert_eq!(list[1].lane, RankedLane::Top);
    assert_eq!(list[1].name, "Garen");
    assert_eq!(list[1].tier, 0);
    assert_eq!(list[1].rank, 3);
    assert_eq!(list[1].overall_rank, 2);
    assert_eq!(list[1].win_rate, Some(50.7));

    assert_eq!(list[2].lane, RankedLane::Mid);
    assert_eq!(list[2].name, "Ekko");
    assert_eq!(list[2].tier, 1);
    assert_eq!(list[2].overall_rank, 3);

    assert_eq!(list[3].lane, RankedLane::Jungle);
    assert_eq!(list[3].name, "Ekko");
    assert_eq!(list[3].tier, 2);
    assert_eq!(list[3].overall_rank, 4);
}

#[test]
fn test_select_trend_probe_target_from_live_tier_list_ranks_by_play_then_pick_rate() {
    use crate::models::ChampionProfile;
    use serde::Deserialize;

    let with_play = parser::RestRankedResponse::deserialize(&serde_json::json!({
        "data": [
            {
                "id": 86,
                "positions": [{ "name": "TOP", "stats": { "play": 40, "pick_rate": 0.04 } }]
            },
            {
                "id": 222,
                "positions": [{ "name": "ADC", "stats": { "play": 120, "pick_rate": 0.14 } }]
            },
            {
                "id": 245,
                "positions": [{ "name": "JUNGLE", "stats": { "play": 90, "pick_rate": 0.08 } }]
            }
        ]
    }))
    .unwrap();
    assert_eq!(
        parser::select_trend_probe_target(&with_play, None, &test_ddragon()),
        Some((222, "adc"))
    );

    let without_play = parser::RestRankedResponse::deserialize(&serde_json::json!({
        "data": [
            {
                "id": 86,
                "positions": [{ "name": "TOP", "stats": { "pick_rate": 0.04 } }]
            },
            {
                "id": 245,
                "positions": [{ "name": "JUNGLE", "stats": { "pick_rate": 0.09 } }]
            }
        ]
    }))
    .unwrap();
    assert_eq!(
        parser::select_trend_probe_target(&without_play, None, &test_ddragon()),
        Some((245, "jungle"))
    );

    let without_positions = parser::RestRankedResponse::deserialize(&serde_json::json!({
        "data": [
            { "id": 86, "average_stats": { "play": 20 }, "positions": [] },
            { "id": 222, "average_stats": { "play": 75 }, "positions": [] }
        ]
    }))
    .unwrap();
    let mut dd = test_ddragon();
    dd.champion_profiles.insert(
        222,
        ChampionProfile {
            tags: vec!["Marksman".to_string()],
            ..Default::default()
        },
    );
    assert_eq!(
        parser::select_trend_probe_target(&without_positions, None, &dd),
        Some((222, "adc"))
    );
}

#[test]
fn test_select_trend_probe_target_falls_back_to_cached_tier_list_then_ddragon_then_none() {
    use crate::models::{ChampionProfile, RankedChampionEntry};
    use serde::Deserialize;

    let empty_live = parser::RestRankedResponse::deserialize(&serde_json::json!({
        "data": []
    }))
    .unwrap();

    let cached = vec![
        RankedChampionEntry {
            id: 86,
            key: "garen".to_string(),
            name: "Garen".to_string(),
            icon_url: String::new(),
            lane: RankedLane::Top,
            tier: 1,
            rank: 4,
            overall_rank: 5,
            win_rate: Some(50.5),
            pick_rate: Some(0.8),
            ban_rate: None,
            role_rate: Some(90.0),
        },
        RankedChampionEntry {
            id: 222,
            key: "jinx".to_string(),
            name: "Jinx".to_string(),
            icon_url: String::new(),
            lane: RankedLane::Adc,
            tier: 0,
            rank: 1,
            overall_rank: 1,
            win_rate: Some(52.1),
            pick_rate: Some(11.5),
            ban_rate: None,
            role_rate: Some(98.0),
        },
    ];
    assert_eq!(
        parser::select_trend_probe_target(&empty_live, Some(&cached), &test_ddragon()),
        Some((222, "adc"))
    );

    let mut dd = test_ddragon();
    assert_eq!(
        parser::select_trend_probe_target(&empty_live, None, &dd),
        Some((86, "mid"))
    );

    dd.champion_profiles.insert(
        86,
        ChampionProfile {
            tags: vec!["Fighter".to_string()],
            ..Default::default()
        },
    );
    assert_eq!(
        parser::select_trend_probe_target(&empty_live, None, &dd),
        Some((86, "top"))
    );

    let empty_dd = DataDragonCache::default();
    assert_eq!(
        parser::select_trend_probe_target(&empty_live, None, &empty_dd),
        None
    );
}
