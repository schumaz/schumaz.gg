use crate::TEST_CLASSIFICATION_MUTEX;
use schumazgg_lib::build_provider::*;
use schumazgg_lib::lcu_injector::FlashKeyPreference;
use schumazgg_lib::models::{AppLocale, ChampionBuild, ItemBlock, ItemBlockKind};
use wiremock::matchers::{method, path};
use wiremock::{Mock, MockServer, ResponseTemplate};

async fn mount_locale_payload(
    server: &MockServer,
    dd_locale: &str,
    items_json: serde_json::Value,
) {
    Mock::given(method("GET"))
        .and(path("/api/versions.json"))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!(["16.24.1"])))
        .mount(server)
        .await;
    Mock::given(method("GET"))
        .and(path(format!("/cdn/16.24.1/data/{dd_locale}/champion.json")))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
            "data": {
                "Ahri": { "id": "Ahri", "key": "103", "name": "Ahri", "image": { "full": "Ahri.png" } }
            }
        })))
        .mount(server)
        .await;
    Mock::given(method("GET"))
        .and(path(format!("/cdn/16.24.1/data/{dd_locale}/runesReforged.json")))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!([])))
        .mount(server)
        .await;
    Mock::given(method("GET"))
        .and(path(format!("/cdn/16.24.1/data/{dd_locale}/item.json")))
        .respond_with(ResponseTemplate::new(200).set_body_json(items_json))
        .mount(server)
        .await;
    Mock::given(method("GET"))
        .and(path(format!("/cdn/16.24.1/data/{dd_locale}/summoner.json")))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
            "data": {
                "SummonerFlash": { "key": "4", "name": "Flash", "description": "Teleports.", "cooldown": [300] },
                "SummonerDot": { "key": "14", "name": "Ignite", "description": "Burns.", "cooldown": [180] }
            }
        })))
        .mount(server)
        .await;
}

#[tokio::test]
#[allow(clippy::await_holding_lock)]
async fn test_ddragon_item_tooltips_and_build_enrichment_e2e() {
    let _lock = TEST_CLASSIFICATION_MUTEX.lock().unwrap();
    let client = reqwest::Client::new();

    // 1. English (`en_US`): Ahri build with Malignance (3118), Gunmetal Greaves (3172),
    //    Knight's Vow (3109), Rabadon (3089), and Mobility Boots (3117).
    let en_server = MockServer::start().await;
    mount_locale_payload(
        &en_server,
        "en_US",
        serde_json::json!({
            "data": {
                "3118": {
                    "name": "Malignance",
                    "gold": { "total": 2700 },
                    "plaintext": "Partner with an ally to protect each other",
                    "description": "<mainText><stats><attention>90</attention> Ability Power<br><attention>600</attention> Mana<br><attention>15</attention> Ability Haste</stats><br><br><passive>Scorn</passive><br>Gain 20 Ultimate Ability Haste.<br><br><passive>Hatefog</passive><br>Damaging a champion with your Ultimate burns the ground beneath them for 3s.</mainText>"
                },
                "3172": {
                    "name": "Gunmetal Greaves",
                    "gold": { "total": 1100 },
                    "plaintext": "Mobility and Tenacity",
                    "description": "<mainText><stats><attention>45%</attention> Attack Speed<br><attention>45</attention> Move Speed</stats></mainText>"
                },
                "3109": {
                    "name": "Knight's Vow",
                    "gold": { "total": 2300 },
                    "plaintext": "Partner with an ally to protect each other",
                    "description": "<mainText><stats><attention>200</attention> Health</stats><br><br><passive>Sacrifice</passive><br>Take 14% of damage.<active>Pledge</active> (0s)<br>Designate an ally.</mainText>"
                },
                "3089": {
                    "name": "Rabadon's Deathcap",
                    "gold": { "total": 3500 },
                    "plaintext": "Massively increases Ability Power",
                    "description": "<mainText><stats><attention>130</attention> Ability Power</stats><br><br><passive>Magical Opus</passive><br>Increases your total Ability Power by 30%.</mainText>"
                },
                "3117": {
                    "name": "Mobility Boots",
                    "gold": { "total": 1000 },
                    "plaintext": "Greatly enhances Move Speed when out of combat",
                    "description": ""
                }
            }
        }),
    )
    .await;

    let en_cache =
        load_ddragon_cache_from_base_url_for_locale(&client, &en_server.uri(), AppLocale::EnUs)
            .await
            .unwrap();
    assert_eq!(en_cache.item_tooltips_version, 2);

    let mut build = ChampionBuild {
        champion_id: 103,
        champion_name: "Ahri".to_string(),
        active_position: "mid".to_string(),
        spell1_id: 4,
        spell2_id: 14,
        supports_spells: true,
        supports_runes: true,
        item_blocks: vec![ItemBlock {
            kind: ItemBlockKind::Core,
            title: "First 3 Items".to_string(),
            item_ids: vec![3118, 3089, 3172, 3109, 3117],
            item_icon_urls: vec![],
        }],
        ..Default::default()
    };

    enrich_build_with_ddragon_for_queue_with_flash_key_and_locale(
        &mut build,
        &en_cache,
        FlashKeyPreference::D,
        AppLocale::EnUs,
        Some(420),
    );

    let malignance = build.item_metadata.get(&3118).expect("3118 enriched");
    assert_eq!(malignance.gold_total, 2700);
    assert_eq!(
        malignance.stats,
        vec!["90 Ability Power", "600 Mana", "15 Ability Haste"]
    );
    assert!(!malignance.plaintext.contains("Partner with an ally"));
    assert!(malignance.plaintext.starts_with("Scorn: Gain 20 Ultimate Ability Haste.\nHatefog:"));

    let greaves = build.item_metadata.get(&3172).expect("3172 enriched");
    assert_eq!(greaves.stats, vec!["45% Attack Speed", "45 Move Speed"]);
    assert!(greaves.plaintext.is_empty());

    let vow = build.item_metadata.get(&3109).expect("3109 enriched");
    assert_eq!(
        vow.plaintext,
        "Sacrifice: Take 14% of damage.\nPledge: Designate an ally."
    );

    let rabadon = build.item_metadata.get(&3089).expect("3089 enriched");
    assert_eq!(
        rabadon.plaintext,
        "Magical Opus: Increases your total Ability Power by 30%."
    );

    let mobis = build.item_metadata.get(&3117).expect("3117 enriched");
    assert_eq!(
        mobis.plaintext,
        "Greatly enhances Move Speed when out of combat"
    );

    // 2. Portuguese (`pt_BR`): verifies localized Malevolência (3118) ignores Knight's Vow plaintext.
    let pt_server = MockServer::start().await;
    mount_locale_payload(
        &pt_server,
        "pt_BR",
        serde_json::json!({
            "data": {
                "3118": {
                    "name": "Malevolência",
                    "gold": { "total": 2700 },
                    "plaintext": "Faça uma Parceria com um aliado para proteger um ao outro",
                    "description": "<mainText><stats><attention>90</attention> de Poder de Habilidade</stats><br><br><passive>Escárnio</passive><br>Recebe 20 de Aceleração de Habilidade da Ultimate.</mainText>"
                }
            }
        }),
    )
    .await;

    let pt_cache =
        load_ddragon_cache_from_base_url_for_locale(&client, &pt_server.uri(), AppLocale::PtBr)
            .await
            .unwrap();
    let pt_malignance = pt_cache.items.get(&3118).expect("pt_BR 3118 parsed");
    assert_eq!(pt_malignance.name, "Malevolência");
    assert_eq!(
        pt_malignance.plaintext,
        "Escárnio: Recebe 20 de Aceleração de Habilidade da Ultimate."
    );
}
