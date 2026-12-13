use super::*;
use crate::build_provider::items::TEST_CLASSIFICATION_MUTEX;
use crate::build_provider::*;
use crate::models::AppLocale;
use std::path::PathBuf;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;
use wiremock::matchers::{method, path};
use wiremock::{Mock, MockServer, ResponseTemplate};

static REFRESH_TEST_SEQ: AtomicU64 = AtomicU64::new(1);

fn temp_refresh_dir(label: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "schumaz_dd_refresh_{}_{}_{}",
        label,
        std::process::id(),
        REFRESH_TEST_SEQ.fetch_add(1, Ordering::Relaxed),
    ));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

async fn mount_core_champions_and_runes(server: &MockServer, version: &str) {
    Mock::given(method("GET"))
        .and(path("/api/versions.json"))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!([version])))
        .mount(server)
        .await;
    Mock::given(method("GET"))
        .and(path(format!("/cdn/{version}/data/en_US/championFull.json")))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
            "data": {
                "Ahri": {
                    "id": "Ahri",
                    "key": "103",
                    "name": "Ahri",
                    "image": { "full": "Ahri.png" },
                    "spells": [
                        { "name": "Orb of Deception", "description": "Throws an orb.", "cooldownBurn": "7", "maxrank": 5, "image": { "full": "AhriQ.png" } }
                    ]
                }
            }
        })))
        .mount(server)
        .await;
    Mock::given(method("GET"))
        .and(path(format!("/cdn/{version}/data/en_US/runesReforged.json")))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!([])))
        .mount(server)
        .await;
}

fn sample_items_json() -> serde_json::Value {
    serde_json::json!({
        "data": {
            "9980": {
                "name": "Test Item",
                "gold": { "total": 2900 },
                "plaintext": "Grants AP"
            },
            "9981": { "name": "Evolved Test Item", "inStore": false, "specialRecipe": 9980 }
        }
    })
}

fn sample_summoners_json() -> serde_json::Value {
    serde_json::json!({
        "data": {
            "SummonerFlash": {
                "key": "4",
                "name": "Flash",
                "description": "Teleports your champion a short distance.",
                "cooldown": [300],
                "image": { "full": "SummonerFlash.png" },
                "modes": ["CLASSIC"]
            }
        }
    })
}

#[tokio::test]
#[allow(clippy::await_holding_lock)]
async fn test_refresh_refuses_to_persist_lz4_when_items_or_spells_are_empty() {
    let _lock = TEST_CLASSIFICATION_MUTEX.lock().unwrap();
    let dir = temp_refresh_dir("incomplete_guard");
    if let Ok(mut g) = get_ddragon_cache_store().write() {
        g.remove(&AppLocale::EnUs);
    }

    let client = reqwest::Client::new();

    // 1. Cold start with item.json returning 503 -> must NOT create metadata_en_US.lz4.
    let missing_items_server = MockServer::start().await;
    mount_core_champions_and_runes(&missing_items_server, "16.40.1").await;
    Mock::given(method("GET"))
        .and(path("/cdn/16.40.1/data/en_US/item.json"))
        .respond_with(ResponseTemplate::new(503))
        .mount(&missing_items_server)
        .await;
    Mock::given(method("GET"))
        .and(path("/cdn/16.40.1/data/en_US/summoner.json"))
        .respond_with(ResponseTemplate::new(200).set_body_json(sample_summoners_json()))
        .mount(&missing_items_server)
        .await;

    let partial_no_items = refresh_ddragon_if_outdated_with_base(
        &client,
        &missing_items_server.uri(),
        Some(&dir),
        AppLocale::EnUs,
    )
    .await
    .unwrap();
    assert!(partial_no_items.items.is_empty());
    assert!(!partial_no_items.spells.is_empty());
    assert!(
        !ddragon_metadata_file_path(&dir, AppLocale::EnUs).exists(),
        "metadata_en_US.lz4 must not be persisted when items are empty"
    );

    // 2. Cold start with summoner.json returning 503 -> must NOT create metadata_en_US.lz4.
    if let Ok(mut g) = get_ddragon_cache_store().write() {
        g.remove(&AppLocale::EnUs);
    }
    let missing_spells_server = MockServer::start().await;
    mount_core_champions_and_runes(&missing_spells_server, "16.40.1").await;
    Mock::given(method("GET"))
        .and(path("/cdn/16.40.1/data/en_US/item.json"))
        .respond_with(ResponseTemplate::new(200).set_body_json(sample_items_json()))
        .mount(&missing_spells_server)
        .await;
    Mock::given(method("GET"))
        .and(path("/cdn/16.40.1/data/en_US/summoner.json"))
        .respond_with(ResponseTemplate::new(503))
        .mount(&missing_spells_server)
        .await;

    let partial_no_spells = refresh_ddragon_if_outdated_with_base(
        &client,
        &missing_spells_server.uri(),
        Some(&dir),
        AppLocale::EnUs,
    )
    .await
    .unwrap();
    assert!(!partial_no_spells.items.is_empty());
    assert!(partial_no_spells.spells.is_empty());
    assert!(
        !ddragon_metadata_file_path(&dir, AppLocale::EnUs).exists(),
        "metadata_en_US.lz4 must not be persisted when spells are empty"
    );

    // 3. Complete fetch recovers from incomplete RAM (spells empty triggers backfill) and persists.
    let complete_server = MockServer::start().await;
    mount_core_champions_and_runes(&complete_server, "16.40.1").await;
    Mock::given(method("GET"))
        .and(path("/cdn/16.40.1/data/en_US/item.json"))
        .respond_with(ResponseTemplate::new(200).set_body_json(sample_items_json()))
        .mount(&complete_server)
        .await;
    Mock::given(method("GET"))
        .and(path("/cdn/16.40.1/data/en_US/summoner.json"))
        .respond_with(ResponseTemplate::new(200).set_body_json(sample_summoners_json()))
        .mount(&complete_server)
        .await;

    let complete = refresh_ddragon_if_outdated_with_base(
        &client,
        &complete_server.uri(),
        Some(&dir),
        AppLocale::EnUs,
    )
    .await
    .unwrap();
    assert!(complete.items.contains_key(&9980));
    assert!(complete.spells.contains_key(&4));
    assert!(ddragon_metadata_file_path(&dir, AppLocale::EnUs).exists());
    assert_eq!(normalize_tear_item_dynamic(9981), 9980);

    // 4. Subsequent patch rollout with empty item.json must preserve prior valid .lz4 & classifications.
    let broken_next_patch = MockServer::start().await;
    mount_core_champions_and_runes(&broken_next_patch, "16.41.1").await;
    Mock::given(method("GET"))
        .and(path("/cdn/16.41.1/data/en_US/item.json"))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({ "data": {} })))
        .mount(&broken_next_patch)
        .await;
    Mock::given(method("GET"))
        .and(path("/cdn/16.41.1/data/en_US/summoner.json"))
        .respond_with(ResponseTemplate::new(200).set_body_json(sample_summoners_json()))
        .mount(&broken_next_patch)
        .await;

    let partial_next = refresh_ddragon_if_outdated_with_base(
        &client,
        &broken_next_patch.uri(),
        Some(&dir),
        AppLocale::EnUs,
    )
    .await
    .unwrap();
    assert_eq!(partial_next.version, "16.41.1");
    assert!(partial_next.items.is_empty());
    assert_eq!(
        normalize_tear_item_dynamic(9981),
        9980,
        "empty item.json must not clobber dynamic item classifications"
    );

    let on_disk = load_ddragon_bundle_from_dir(&dir, AppLocale::EnUs).unwrap();
    assert_eq!(
        on_disk.ddragon.version, "16.40.1",
        "existing complete metadata_en_US.lz4 must not be overwritten by an incomplete bundle"
    );

    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
#[allow(clippy::await_holding_lock)]
async fn test_refresh_ddragon_if_outdated_serializes_concurrent_fetches_with_mutex() {
    let _lock = TEST_CLASSIFICATION_MUTEX.lock().unwrap();
    let dir = temp_refresh_dir("concurrent_mutex");
    if let Ok(mut g) = get_ddragon_cache_store().write() {
        g.remove(&AppLocale::EnUs);
    }

    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/api/versions.json"))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!(["16.42.1"])))
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .and(path("/cdn/16.42.1/data/en_US/championFull.json"))
        .respond_with(
            ResponseTemplate::new(200)
                .set_delay(Duration::from_millis(60))
                .set_body_json(serde_json::json!({
                    "data": {
                        "Ahri": {
                            "id": "Ahri",
                            "key": "103",
                            "name": "Ahri",
                            "image": { "full": "Ahri.png" },
                            "spells": [
                                { "name": "Orb of Deception", "description": "Throws an orb.", "cooldownBurn": "7", "maxrank": 5, "image": { "full": "AhriQ.png" } }
                            ]
                        }
                    }
                })),
        )
        .expect(1)
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .and(path("/cdn/16.42.1/data/en_US/runesReforged.json"))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!([])))
        .expect(1)
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .and(path("/cdn/16.42.1/data/en_US/item.json"))
        .respond_with(ResponseTemplate::new(200).set_body_json(sample_items_json()))
        .expect(1)
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .and(path("/cdn/16.42.1/data/en_US/summoner.json"))
        .respond_with(ResponseTemplate::new(200).set_body_json(sample_summoners_json()))
        .expect(1)
        .mount(&server)
        .await;

    let client = reqwest::Client::new();
    let base_url = server.uri();
    let (res_a, res_b) = tokio::join!(
        refresh_ddragon_if_outdated_with_base(&client, &base_url, Some(&dir), AppLocale::EnUs),
        refresh_ddragon_if_outdated_with_base(&client, &base_url, Some(&dir), AppLocale::EnUs),
    );
    let cache_a = res_a.unwrap();
    let cache_b = res_b.unwrap();
    assert_eq!(cache_a.version, "16.42.1");
    assert!(
        Arc::ptr_eq(&cache_a, &cache_b),
        "second concurrent refresh must reuse the serialized Arc from RAM without refetching"
    );

    let _ = std::fs::remove_dir_all(&dir);
}
