use super::cache::{
    DataDragonDiskBundle, ddragon_metadata_file_path, get_ddragon_cache_store,
    load_ddragon_bundle_from_dir, refresh_ddragon_if_outdated_with_base,
    save_ddragon_bundle_to_dir,
};
use crate::build_provider::items::TEST_CLASSIFICATION_MUTEX;
use crate::build_provider::models::{
    DDRAGON_ITEM_TOOLTIPS_VERSION, DataDragonCache, ItemMetadata, SpellMetadata,
};
use crate::models::AppLocale;
use wiremock::matchers::{method, path};
use wiremock::{Mock, MockServer, ResponseTemplate};

#[tokio::test]
#[allow(clippy::await_holding_lock)]
async fn test_stale_item_tooltips_version_backfills_corrupted_disk_cache_on_same_patch() {
    let _lock = TEST_CLASSIFICATION_MUTEX.lock().unwrap();
    let dir = std::env::temp_dir().join(format!(
        "schumaz_dd_backfill_test_{}_{}",
        std::process::id(),
        crate::storage::now_unix_secs()
    ));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    if let Ok(mut g) = get_ddragon_cache_store().write() {
        g.remove(&AppLocale::EnUs);
    }

    // Seed disk cache on patch 16.43.1 with `item_tooltips_version = 0` and corrupted Malignance text.
    let mut legacy = DataDragonCache {
        version: "16.43.1".to_string(),
        item_tooltips_version: 0,
        ..Default::default()
    };
    legacy.items.insert(
        3118,
        ItemMetadata {
            id: 3118,
            name: "Malignance".to_string(),
            gold_total: 2700,
            stats: vec!["90 Ability Power".to_string()],
            plaintext: "Partner with an ally to protect each other".to_string(),
        },
    );
    legacy.spells.insert(
        4,
        SpellMetadata {
            id: 4,
            name: "Flash".to_string(),
            description: "Teleports.".to_string(),
            ..Default::default()
        },
    );
    save_ddragon_bundle_to_dir(&dir, AppLocale::EnUs, &DataDragonDiskBundle { ddragon: legacy })
        .unwrap();

    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/api/versions.json"))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!(["16.43.1"])))
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .and(path("/cdn/16.43.1/data/en_US/championFull.json"))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
            "data": {
                "Ahri": {
                    "id": "Ahri",
                    "key": "103",
                    "name": "Ahri",
                    "image": { "full": "Ahri.png" },
                    "spells": [{ "name": "Orb", "description": "Throws.", "cooldownBurn": "7", "maxrank": 5 }]
                }
            }
        })))
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .and(path("/cdn/16.43.1/data/en_US/runesReforged.json"))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!([])))
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .and(path("/cdn/16.43.1/data/en_US/item.json"))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
            "data": {
                "3118": {
                    "name": "Malignance",
                    "gold": { "total": 2700 },
                    "plaintext": "Partner with an ally to protect each other",
                    "description": "<mainText><stats><attention>90</attention> Ability Power</stats><br><br><passive>Scorn</passive><br>Gain 20 Ultimate Ability Haste.</mainText>"
                }
            }
        })))
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .and(path("/cdn/16.43.1/data/en_US/summoner.json"))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
            "data": {
                "SummonerFlash": { "key": "4", "name": "Flash", "description": "Teleports.", "cooldown": [300] }
            }
        })))
        .mount(&server)
        .await;

    let client = reqwest::Client::new();
    let refreshed =
        refresh_ddragon_if_outdated_with_base(&client, &server.uri(), Some(&dir), AppLocale::EnUs)
            .await
            .unwrap();
    assert_eq!(refreshed.item_tooltips_version, DDRAGON_ITEM_TOOLTIPS_VERSION);
    assert_eq!(
        refreshed.items.get(&3118).unwrap().plaintext,
        "Scorn: Gain 20 Ultimate Ability Haste."
    );

    assert!(ddragon_metadata_file_path(&dir, AppLocale::EnUs).exists());
    let persisted = load_ddragon_bundle_from_dir(&dir, AppLocale::EnUs).unwrap();
    assert_eq!(
        persisted.ddragon.item_tooltips_version,
        DDRAGON_ITEM_TOOLTIPS_VERSION
    );
    assert_eq!(
        persisted.ddragon.items.get(&3118).unwrap().plaintext,
        "Scorn: Gain 20 Ultimate Ability Haste."
    );

    if let Ok(mut g) = get_ddragon_cache_store().write() {
        g.remove(&AppLocale::EnUs);
    }
    let _ = std::fs::remove_dir_all(&dir);
}
