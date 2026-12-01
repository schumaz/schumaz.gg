use super::*;
use crate::build_provider::patch::parse_iso8601_to_unix;
use crate::models::{ChampionMetadata, QUEUE_SOLO_DUO};
use crate::storage::TieredCache;
use std::collections::HashMap;
use std::time::Duration;
use wiremock::matchers::{method, path, query_param};
use wiremock::{Mock, MockServer, ResponseTemplate};

fn ranked_ddragon_cache() -> DataDragonCache {
    let mut champions = HashMap::new();
    for (id, key, name) in [
        (103, "Ahri", "Ahri"),
        (238, "Zed", "Zed"),
        (122, "Darius", "Darius"),
    ] {
        champions.insert(
            id,
            ChampionMetadata {
                champion_id: id,
                key_name: key.to_string(),
                display_name: name.to_string(),
                icon_url: format!("https://example.com/{key}.png"),
            },
        );
    }
    DataDragonCache {
        version: "16.22.1".to_string(),
        champions,
        ..Default::default()
    }
}

fn ranked_ahri_payload(
    play: u64,
    trend_iso: Option<&str>,
    core_ids: [i32; 3],
) -> serde_json::Value {
    let trends = match trend_iso {
        Some(iso) => serde_json::json!({ "win": [{ "version": "16.22", "created_at": iso }] }),
        None => serde_json::json!({}),
    };
    serde_json::json!({
        "data": {
            "damage_type": "AP",
            "summary": { "average_stats": { "win_rate": 0.52, "pick_rate": 0.09, "play": play } },
            "trends": trends,
            "runes": [{
                "primary_page_id": 8100,
                "secondary_page_id": 8200,
                "primary_rune_ids": [8112, 8126, 8138, 8135],
                "secondary_rune_ids": [8226, 8210],
                "stat_mod_ids": [5008, 5008, 5001],
                "play": play,
                "win": play / 2
            }],
            "summoner_spells": [{ "ids": [4, 14], "play": play, "win": play / 2 }],
            "starter_items": [{ "ids": [1056, 2003], "play": play, "win": play / 2 }],
            "boots": [{ "ids": [3020], "play": play, "win": play / 2 }],
            "core_items": [{ "ids": core_ids, "play": play, "win": play / 2 }],
            "last_items": [{ "ids": [3157], "play": play, "win": play / 2 }],
            "counters": [
                { "champion_id": 238, "play": 400, "win": 220 },
                { "champion_id": 122, "play": 300, "win": 100 }
            ]
        }
    })
}

#[tokio::test]
async fn test_build_48h_fallback_aligns_lane_roster_skips_stale_mcp_and_expires_at_exact_window() {
    let dir = std::env::temp_dir().join(format!(
        "schumazgg_build_fb_align_{}",
        std::process::id()
    ));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();

    let mock_server = MockServer::start().await;
    let created_iso = "2026-11-14T08:00:00Z";
    let created_unix = parse_iso8601_to_unix(created_iso).unwrap();
    let now_47h = created_unix + 47 * 3600; // remaining_seconds = 3600 (1h)

    Mock::given(method("GET"))
        .and(path("/fb_align/global/champions/ranked/versions"))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
            "data": ["16.22", "16.21"]
        })))
        .mount(&mock_server)
        .await;

    Mock::given(method("GET"))
        .and(path("/fb_align/global/champions/ranked/103/mid"))
        .and(query_param("version", "16.22"))
        .respond_with(
            ResponseTemplate::new(200)
                .set_body_json(ranked_ahri_payload(120, Some(created_iso), [6655, 4645, 3089])),
        )
        .expect(2)
        .mount(&mock_server)
        .await;

    Mock::given(method("GET"))
        .and(path("/fb_align/global/champions/ranked/103/mid"))
        .and(query_param("version", "16.21"))
        .respond_with(
            ResponseTemplate::new(200)
                .set_body_json(ranked_ahri_payload(25000, None, [3118, 4645, 3089])),
        )
        .expect(1)
        .mount(&mock_server)
        .await;

    // Mature 16.21 lane roster includes Zed (238) in MID, excludes Darius (122, TOP only)
    Mock::given(method("GET"))
        .and(path("/fb_align/global/champions/ranked"))
        .and(query_param("tier", "emerald_plus"))
        .and(query_param("version", "16.21"))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
            "data": [
                { "id": 103, "positions": [{ "name": "MID", "stats": { "play": 20000, "role_rate": 0.95 } }] },
                { "id": 238, "positions": [{ "name": "MID", "stats": { "play": 18000, "role_rate": 0.90 } }] },
                { "id": 122, "positions": [{ "name": "TOP", "stats": { "play": 22000, "role_rate": 0.98 } }] }
            ]
        })))
        .expect(1)
        .mount(&mock_server)
        .await;

    // 16.22 lane roster must ONLY be queried after the 48h window expires (not during fallback!)
    Mock::given(method("GET"))
        .and(path("/fb_align/global/champions/ranked"))
        .and(query_param("tier", "emerald_plus"))
        .and(query_param("version", "16.22"))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
            "data": [
                { "id": 103, "positions": [{ "name": "MID", "stats": { "play": 120, "role_rate": 0.95 } }] },
                { "id": 238, "positions": [{ "name": "MID", "stats": { "play": 90, "role_rate": 0.90 } }] }
            ]
        })))
        .expect(1)
        .mount(&mock_server)
        .await;

    // MCP depth (which always serves latest 16.22) must be called ONCE total — ONLY after expiry!
    Mock::given(method("POST"))
        .and(path("/fb_align/mcp"))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
            "jsonrpc": "2.0",
            "id": 1,
            "result": {
                "content": [{
                    "type": "text",
                    "text": "class LolGetChampionAnalysis: data\nclass Data: fourth_items\nLolGetChampionAnalysis(Data([FourthItem([3135],500,280,0.25)]))"
                }]
            }
        })))
        .expect(1)
        .mount(&mock_server)
        .await;

    let client = reqwest::Client::new();
    let dd = ranked_ddragon_cache();
    let base = format!("{}/fb_align", mock_server.uri());
    let mcp = format!("{}/fb_align/mcp", mock_server.uri());
    let query_at = |now_unix| {
        BuildQuery::new(103, QUEUE_SOLO_DUO)
            .with_filters(Some("mid"), Some("emerald_plus"), Some("global"), None)
            .with_endpoints(&base, &mcp)
            .with_patch_48h_protection(true)
            .with_locale(crate::models::AppLocale::EnUs)
            .with_builds_dir(Some(&dir))
            .with_now_unix(now_unix)
    };

    // 1. At 47h: fallback to 16.21, fetches 16.21 lane_roster, skips MCP depth (still 0 calls)
    let fallback_build = resolve_recommended_build(&client, &query_at(now_47h), &dd, None)
        .await
        .expect("fallback build should succeed");
    assert_eq!(fallback_build.active_patch, "16.21");
    assert!(fallback_build.patch_fallback_applied);
    assert_eq!(fallback_build.patch_protection_remaining_hours, Some(1));
    assert_eq!(fallback_build.item_blocks[1].item_ids, vec![3118, 4645, 3089]);
    let matchups = fallback_build
        .lane_matchups
        .as_ref()
        .expect("16.21 lane roster should filter matchups");
    let all_ids: Vec<i32> = matchups
        .hard
        .iter()
        .chain(matchups.favorable.iter())
        .map(|m| m.champion_id)
        .collect();
    assert!(all_ids.contains(&238), "Mid laner Zed should be kept");
    assert!(!all_ids.contains(&122), "Top laner Darius should be filtered by 16.21 roster");

    // 2. At 47h 59m 59s: disk hit with 0 extra network calls
    build_provider_caches().builds.clear_ram();
    let disk_hit = resolve_recommended_build(&client, &query_at(now_47h + 3599), &dd, None)
        .await
        .expect("disk hit before window end");
    assert_eq!(disk_hit.active_patch, "16.21");
    assert!(disk_hit.patch_fallback_applied);
    assert_eq!(disk_hit.patch_protection_remaining_hours, Some(1));

    // 3. At exact 48h (now_47h + 3600): disk envelope expires -> fetches 16.22 + 16.22 roster + MCP
    build_provider_caches().builds.clear_ram();
    let post_window = resolve_recommended_build(&client, &query_at(now_47h + 3600), &dd, None)
        .await
        .expect("build after 48h window should transition to 16.22");
    assert_eq!(post_window.active_patch, "16.22");
    assert!(!post_window.patch_fallback_applied);
    assert_eq!(post_window.patch_protection_remaining_hours, None);
    assert_eq!(post_window.item_blocks[1].item_ids, vec![6655, 4645, 3089]);
    assert!(
        post_window.item_blocks[3].item_ids.contains(&3135),
        "MCP depth item 3135 should merge once effective_patch == latest 16.22"
    );

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn test_should_fetch_mcp_depth_and_ram_max_ttl_bound() {
    let versions = vec!["16.22".to_string(), "16.21".to_string()];
    assert!(!should_fetch_mcp_depth(&versions, "16.21", true));
    assert!(!should_fetch_mcp_depth(&versions, "16.21", false));
    assert!(should_fetch_mcp_depth(&versions, "16.22", false));
    assert!(should_fetch_mcp_depth(&[], "16.21", false));
    assert!(should_fetch_mcp_depth(&versions, "", false));

    let cache: TieredCache<String, i32> = TieredCache::new();
    cache.insert_ram_with_ttl("k".to_string(), "16.21", 42, Some(Duration::ZERO));
    assert!(
        cache.get_ram(&"k".to_string(), Some(Duration::from_secs(900))).is_none(),
        "per-entry max_ttl must override longer caller TTL"
    );
    cache.insert_ram_with_ttl(
        "k2".to_string(),
        "16.21",
        99,
        Some(Duration::from_secs(60)),
    );
    assert_eq!(
        cache
            .get_ram(&"k2".to_string(), Some(Duration::from_secs(900)))
            .map(|e| e.payload),
        Some(99)
    );
}
