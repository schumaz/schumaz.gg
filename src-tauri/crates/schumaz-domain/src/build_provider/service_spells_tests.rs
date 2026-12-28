use super::*;
use crate::models::{ChampionMetadata, QUEUE_ARAM, QUEUE_ARAM_MAYHEM, SpellMetadata};
use std::collections::HashMap;
use wiremock::matchers::{method, path};
use wiremock::{Mock, MockServer, ResponseTemplate};

fn ddragon_cache_with_real_spell_modes() -> DataDragonCache {
    let mut champions = HashMap::new();
    champions.insert(
        117,
        ChampionMetadata {
            champion_id: 117,
            key_name: "Lulu".to_string(),
            display_name: "Lulu".to_string(),
            icon_url: "https://example.com/lulu.png".to_string(),
        },
    );
    let spell_entries: &[(i32, &str, &[&str])] = &[
        (4, "Flash", &["CLASSIC", "ARAM", "KIWI"]),
        (3, "Exaustão", &["CLASSIC", "ARAM"]),
        (12, "Teleporte", &["CLASSIC"]),
        (32, "Marca", &["ARAM", "KIWI"]),
        (7, "Curar", &["CLASSIC", "ARAM", "KIWI"]),
        (21, "Barreira", &["CLASSIC", "ARAM", "KIWI"]),
    ];
    let spells = spell_entries
        .iter()
        .map(|&(id, name, modes)| {
            (
                id,
                SpellMetadata {
                    id,
                    name: name.to_string(),
                    icon_url: format!("https://example.com/{id}.png"),
                    modes: modes.iter().map(|m| (*m).to_string()).collect(),
                    ..Default::default()
                },
            )
        })
        .collect();

    DataDragonCache {
        version: "16.22.1".to_string(),
        champions,
        runes: HashMap::new(),
        spells,
        ..Default::default()
    }
}

#[tokio::test]
async fn test_lulu_aram_mayhem_filters_exhaust_in_fast_spells_and_full_build_while_classic_aram_keeps_it()
 {
    let mock_server = MockServer::start().await;

    Mock::given(method("GET"))
        .and(path("/mayhem_spells/global/champions/ranked/versions"))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
            "data": ["16.22"]
        })))
        .mount(&mock_server)
        .await;

    Mock::given(method("GET"))
        .and(path("/mayhem_spells/global/champions/aram/117/none"))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
            "data": {
                "damage_type": "AP",
                "summary": { "average_stats": { "win_rate": 0.52, "pick_rate": 0.06, "play": 25000 } },
                "runes": [{
                    "primary_page_id": 8200,
                    "secondary_page_id": 8300,
                    "primary_rune_ids": [8214, 8226, 8210, 8237],
                    "secondary_rune_ids": [8345, 8347],
                    "stat_mod_ids": [5007, 5008, 5001],
                    "play": 18000,
                    "win": 9500
                }],
                "summoner_spells": [
                    { "ids": [3, 4], "play": 19000, "win": 10000 },
                    { "ids": [4, 7], "play": 9000, "win": 4700 },
                    { "ids": [4, 21], "play": 5500, "win": 2800 }
                ],
                "starter_items": [{ "ids": [3802, 2003], "play": 14000, "win": 7300 }],
                "boots": [{ "ids": [3158], "play": 21000, "win": 11000 }],
                "core_items": [{ "ids": [6617, 3504, 3107], "play": 12000, "win": 6400 }],
                "last_items": [{ "ids": [3222], "play": 9000, "win": 4800 }]
            }
        })))
        .mount(&mock_server)
        .await;

    Mock::given(method("POST"))
        .and(path("/mayhem_spells/mcp"))
        .respond_with(ResponseTemplate::new(500))
        .mount(&mock_server)
        .await;

    let client = reqwest::Client::new();
    let cache = ddragon_cache_with_real_spell_modes();
    let rest_base = format!("{}/mayhem_spells", mock_server.uri());
    let mcp_url = format!("{}/mayhem_spells/mcp", mock_server.uri());

    // 1. ARAM Mayhem (2400 / "KIWI"): fast spells and full build must drop Exhaust (3)
    let (fast_tx, fast_rx) = tokio::sync::oneshot::channel();
    let mayhem_query = BuildQuery::new(117, QUEUE_ARAM_MAYHEM)
        .with_filters(None, None, None, Some("16.22"))
        .with_endpoints(&rest_base, &mcp_url);
    let mayhem_build = resolve_recommended_build(&client, &mayhem_query, &cache, Some(fast_tx))
        .await
        .expect("Lulu ARAM Mayhem build should succeed");

    let fast_mayhem = fast_rx.await.expect("Fast spells should be emitted");
    assert_eq!((fast_mayhem.spell1_id, fast_mayhem.spell2_id), (4, 7));
    assert_ne!(mayhem_build.spell1_id, 3);
    assert_ne!(mayhem_build.spell2_id, 3);
    assert_eq!(
        mayhem_build
            .spell_options
            .iter()
            .map(|o| (o.spell1_id, o.spell2_id))
            .collect::<Vec<_>>(),
        vec![(4, 7), (4, 21)]
    );

    // 2. Classic ARAM (450 / "ARAM"): Exhaust (3) remains allowed while listed in DataDragon "ARAM"
    let (fast_aram_tx, fast_aram_rx) = tokio::sync::oneshot::channel();
    let aram_query = BuildQuery::new(117, QUEUE_ARAM)
        .with_filters(None, None, None, Some("16.22"))
        .with_endpoints(&rest_base, &mcp_url);
    let aram_build = resolve_recommended_build(&client, &aram_query, &cache, Some(fast_aram_tx))
        .await
        .expect("Lulu Classic ARAM build should succeed");

    let fast_aram = fast_aram_rx.await.expect("Fast spells should be emitted");
    assert_eq!((fast_aram.spell1_id, fast_aram.spell2_id), (4, 3));
    assert_eq!(
        aram_build
            .spell_options
            .iter()
            .map(|o| (o.spell1_id, o.spell2_id))
            .collect::<Vec<_>>(),
        vec![(4, 3), (4, 7)]
    );
}

#[tokio::test]
async fn test_ram_build_stamp_skips_enrichment_on_hot_hit_reapplies_spells_on_flash_flip_and_reenriches_on_version_change()
 {
    use crate::build_provider::analytics::arena::{ArenaBuildQuery, fetch_arena_champion_build_with_query};
    use crate::models::{AppLocale, FlashKeyPreference};

    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/stamp_test/global/champions/ranked/versions"))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({ "data": ["16.22"] })))
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .and(path("/stamp_test/global/champions/aram/117/none"))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
            "data": {
                "damage_type": "AP",
                "summary": { "average_stats": { "win_rate": 0.52, "pick_rate": 0.06, "play": 25000 } },
                "runes": [{
                    "primary_page_id": 8200, "secondary_page_id": 8300,
                    "primary_rune_ids": [8214, 8226, 8210, 8237], "secondary_rune_ids": [8345, 8347],
                    "stat_mod_ids": [5007, 5008, 5001], "play": 18000, "win": 9500
                }],
                "summoner_spells": [{ "ids": [4, 7], "play": 9000, "win": 4700 }],
                "starter_items": [{ "ids": [3802, 2003], "play": 14000, "win": 7300 }],
                "boots": [{ "ids": [3158], "play": 21000, "win": 11000 }],
                "core_items": [{ "ids": [6617, 3504, 3107], "play": 12000, "win": 6400 }],
                "last_items": [{ "ids": [3222], "play": 9000, "win": 4800 }]
            }
        })))
        .expect(1)
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .and(path("/stamp_test/global/champions/arena/versions"))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({ "data": ["16.22"] })))
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .and(path("/stamp_test/global/champions/arena/117"))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
            "data": {
                "summary": { "average_stats": { "win": 100, "play": 200, "total_place": 700, "first_place": 30, "pick_rate": 0.05, "ban_rate": 0.01, "tier": 2, "rank": 20 } },
                "starter_items": [{ "ids": [220001], "play": 150, "win": 80 }],
                "boots": [{ "ids": [3158], "play": 150, "win": 80 }],
                "core_items": [{ "ids": [6617, 3504, 3107], "play": 150, "win": 80 }],
                "last_items": [{ "ids": [3222], "play": 120, "win": 65 }],
                "augment_group": []
            }
        })))
        .expect(1)
        .mount(&server)
        .await;

    let client = reqwest::Client::new();
    let mut dd = ddragon_cache_with_real_spell_modes();
    let rest_base = format!("{}/stamp_test", server.uri());
    let mcp_url = format!("{}/stamp_test/mcp", server.uri());

    // 1. Standard build: cold network fetch stamps ("16.22.1|en_US|D").
    let q_d = BuildQuery::new(117, QUEUE_ARAM)
        .with_filters(None, None, None, Some("16.22"))
        .with_endpoints(&rest_base, &mcp_url)
        .with_locale(AppLocale::EnUs)
        .with_flash_key(FlashKeyPreference::D);
    let b1 = resolve_recommended_build(&client, &q_d, &dd, None).await.unwrap();
    assert_eq!((b1.spell1_id, b1.spell2_id, b1.champion_icon_url.as_str()), (4, 7, "https://example.com/lulu.png"));

    // 2. Mutate dd icon under SAME version: hot RAM hit skips enrich_build_with_ddragon completely.
    dd.champions.get_mut(&117).unwrap().icon_url = "https://example.com/lulu_v2.png".to_string();
    let b2 = resolve_recommended_build(&client, &q_d, &dd, None).await.unwrap();
    assert_eq!((b2.spell1_id, b2.spell2_id, b2.champion_icon_url.as_str()), (4, 7, "https://example.com/lulu.png"));

    // 3. Flip Flash D -> F under SAME version: re-applies ONLY spells (skips full enrichment) & updates stamp.
    let q_f = q_d.clone().with_flash_key(FlashKeyPreference::F);
    let b3 = resolve_recommended_build(&client, &q_f, &dd, None).await.unwrap();
    assert_eq!((b3.spell1_id, b3.spell2_id, b3.champion_icon_url.as_str()), (7, 4, "https://example.com/lulu.png"));

    // 4. Bump ddragon.version -> runs full enrichment on RAM entry with 0 extra network calls.
    dd.version = "16.23.1".to_string();
    let b4 = resolve_recommended_build(&client, &q_f, &dd, None).await.unwrap();
    assert_eq!((b4.spell1_id, b4.spell2_id, b4.champion_icon_url.as_str()), (7, 4, "https://example.com/lulu_v2.png"));

    // 5. Arena build: hot RAM hit skips enrichment until ddragon.version changes.
    let arena_q = ArenaBuildQuery {
        rest_base: &rest_base, champion_id: 117, patch: Some("16.22"),
        patch_48h_protection: false, now_unix: 2_000_000_000, locale: AppLocale::EnUs, arena_dir: None,
    };
    let a1 = fetch_arena_champion_build_with_query(&client, &arena_q, &dd).await.unwrap();
    assert_eq!(a1.champion_icon_url, "https://example.com/lulu_v2.png");
    dd.champions.get_mut(&117).unwrap().icon_url = "https://example.com/lulu_v3.png".to_string();
    let a2 = fetch_arena_champion_build_with_query(&client, &arena_q, &dd).await.unwrap();
    assert_eq!(a2.champion_icon_url, "https://example.com/lulu_v2.png");
    dd.version = "16.24.1".to_string();
    let a3 = fetch_arena_champion_build_with_query(&client, &arena_q, &dd).await.unwrap();
    assert_eq!(a3.champion_icon_url, "https://example.com/lulu_v3.png");
}
