use super::{ArenaTierQuery, fetch_arena_tier_list_with_query};
use crate::build_provider::cache::build_provider_caches;
use crate::build_provider::models::{ChampionMetadata, DataDragonCache};
use crate::models::AppLocale;
use serde_json::json;
use std::collections::HashMap;
use wiremock::matchers::{method, path, query_param};
use wiremock::{Mock, MockServer, ResponseTemplate};

fn make_arena_dd() -> DataDragonCache {
    let mut champions = HashMap::new();
    champions.insert(
        350,
        ChampionMetadata {
            champion_id: 350,
            key_name: "Yuumi".to_string(),
            display_name: "Yuumi".to_string(),
            icon_url: "https://ddragon.leagueoflegends.com/cdn/16.22.1/img/champion/Yuumi.png"
                .to_string(),
        },
    );
    DataDragonCache {
        version: "16.22.1".to_string(),
        champions,
        ..Default::default()
    }
}

fn mature_arena_tier_json(version: &str) -> serde_json::Value {
    json!({
        "meta": { "version": version },
        "data": [{
            "id": 350,
            "is_rip": false,
            "average_stats": {
                "win": 5200, "play": 10000, "total_place": 33000, "first_place": 1500,
                "pick_rate": 0.07, "ban_rate": 0.14, "tier": 1, "rank": 1,
                "tier_data": { "tier": 1, "rank": 1 }
            }
        }]
    })
}

#[tokio::test]
async fn test_arena_tier_fallback_without_window_timestamp_expires_after_1h() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/arena_fb_ttl/global/champions/arena/versions"))
        .respond_with(
            ResponseTemplate::new(200).set_body_json(json!({ "data": ["16.22", "16.21"] })),
        )
        .mount(&server)
        .await;
    // Initial probe on 16.22 has < 30 matches -> triggers fallback; 2nd probe after 1h has mature sample
    Mock::given(method("GET"))
        .and(path("/arena_fb_ttl/global/champions/arena"))
        .and(query_param("version", "16.22"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "meta": { "version": "16.22", "match_count": 10 },
            "data": [{ "id": 350, "average_stats": { "win": 5, "play": 10, "tier_data": { "tier": 2, "rank": 5 } } }]
        })))
        .up_to_n_times(1)
        .expect(1)
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .and(path("/arena_fb_ttl/global/champions/arena"))
        .and(query_param("version", "16.22"))
        .respond_with(ResponseTemplate::new(200).set_body_json(mature_arena_tier_json("16.22")))
        .expect(1)
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .and(path("/arena_fb_ttl/global/champions/arena"))
        .and(query_param("version", "16.21"))
        .respond_with(ResponseTemplate::new(200).set_body_json(mature_arena_tier_json("16.21")))
        .expect(1)
        .mount(&server)
        .await;

    let tmp_dir = std::env::temp_dir().join(format!("schumaz_arena_fb_ttl_{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&tmp_dir);
    std::fs::create_dir_all(&tmp_dir).unwrap();

    let client = reqwest::Client::new();
    let dd = make_arena_dd();
    let now = crate::storage::now_unix_secs();
    let base = format!("{}/arena_fb_ttl", server.uri());
    let query_at = |now_unix| ArenaTierQuery {
        rest_base: &base,
        patch: None,
        patch_48h_protection: true,
        now_unix,
        locale: AppLocale::EnUs,
        arena_dir: Some(tmp_dir.as_path()),
    };

    let first = fetch_arena_tier_list_with_query(&client, &query_at(now), &dd)
        .await
        .unwrap();
    assert_eq!(first.active_patch, "16.21");
    assert!(first.patch_fallback_applied);

    // 1s before 1h unknown-window fallback cap -> disk hit (0 network calls)
    build_provider_caches().arena_tiers.clear_ram();
    let still_cached = fetch_arena_tier_list_with_query(
        &client,
        &query_at(now + crate::storage::FALLBACK_UNKNOWN_WINDOW_TTL_SECS - 1),
        &dd,
    )
    .await
    .unwrap();
    assert_eq!(still_cached.active_patch, "16.21");
    assert!(still_cached.patch_fallback_applied);

    // At exact 1h cap -> expires and refreshes onto mature 16.22
    build_provider_caches().arena_tiers.clear_ram();
    let refreshed = fetch_arena_tier_list_with_query(
        &client,
        &query_at(now + crate::storage::FALLBACK_UNKNOWN_WINDOW_TTL_SECS),
        &dd,
    )
    .await
    .unwrap();
    assert_eq!(refreshed.active_patch, "16.22");
    assert!(!refreshed.patch_fallback_applied);

    let _ = std::fs::remove_dir_all(&tmp_dir);
}
