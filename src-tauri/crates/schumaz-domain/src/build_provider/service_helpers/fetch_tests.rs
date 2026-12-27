use super::super::super::query::BuildQuery;
use super::super::super::service::resolve_recommended_build;
use crate::models::{ChampionMetadata, DataDragonCache, QUEUE_ARAM};
use std::collections::HashMap;
use std::time::{Duration, Instant};
use wiremock::matchers::{body_partial_json, method, path, query_param};
use wiremock::{Mock, MockServer, ResponseTemplate};

fn aram_test_ddragon_cache() -> DataDragonCache {
    let mut champions = HashMap::new();
    champions.insert(
        39,
        ChampionMetadata {
            champion_id: 39,
            key_name: "Irelia".to_string(),
            display_name: "Irelia".to_string(),
            icon_url: "https://example.com/irelia.png".to_string(),
        },
    );
    DataDragonCache {
        version: "16.22.1".to_string(),
        champions,
        ..Default::default()
    }
}

fn aram_irelia_payload(play: u64, core_ids: [i32; 3]) -> serde_json::Value {
    serde_json::json!({
        "data": {
            "summary": {
                "id": 39,
                "average_stats": { "play": play, "win_rate": 0.51, "pick_rate": 0.04 },
                "roles": [{ "name": "FIGHTER", "stats": { "play": play, "win": play / 2 } }]
            },
            "summoner_spells": [{ "ids": [4, 32], "play": play, "win": play / 2 }],
            "starter_items": [{ "ids": [3184, 2003], "play": play, "win": play / 2 }],
            "boots": [{ "ids": [3111], "play": play, "win": play / 2 }],
            "core_items": [{ "ids": core_ids, "play": play, "win": play / 2 }],
            "last_items": [
                { "ids": [3153], "play": play, "win": play / 2 },
                { "ids": [6610], "play": play, "win": play / 2 },
                { "ids": [6333], "play": play, "win": play / 2 },
                { "ids": [3078], "play": play / 2, "win": play / 4 }
            ],
            "runes": [{
                "primary_page_id": 8000,
                "primary_rune_ids": [8010, 9111, 9104, 8299],
                "secondary_page_id": 8400,
                "secondary_rune_ids": [8473, 8453],
                "stat_mod_ids": [5005, 5008, 5001],
                "play": play,
                "win": play / 2
            }]
        }
    })
}

fn mcp_depth_response(fourth_item_id: i32) -> serde_json::Value {
    serde_json::json!({
        "jsonrpc": "2.0",
        "id": 1,
        "result": {
            "content": [{
                "type": "text",
                "text": format!(
                    "class LolGetChampionAnalysis: data\nclass Data: fourth_items\nLolGetChampionAnalysis(Data([FourthItem([{fourth_item_id}],500,280,0.25)]))"
                )
            }]
        }
    })
}

#[tokio::test]
async fn test_speculative_mcp_depth_runs_concurrently_with_rest_on_latest_patch() {
    let mock_server = MockServer::start().await;

    Mock::given(method("GET"))
        .and(path("/par_mcp/global/champions/ranked/versions"))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
            "data": ["16.22", "16.21"]
        })))
        .mount(&mock_server)
        .await;

    Mock::given(method("GET"))
        .and(path("/par_mcp/global/champions/aram/39/none"))
        .and(query_param("tier", "all"))
        .and(query_param("version", "16.22"))
        .respond_with(
            ResponseTemplate::new(200)
                .set_delay(Duration::from_millis(300))
                .set_body_json(aram_irelia_payload(2500, [3153, 6610, 6333])),
        )
        .expect(1)
        .mount(&mock_server)
        .await;

    Mock::given(method("POST"))
        .and(path("/par_mcp/mcp"))
        .respond_with(
            ResponseTemplate::new(200)
                .set_delay(Duration::from_millis(300))
                .set_body_json(mcp_depth_response(3053)),
        )
        .expect(1)
        .mount(&mock_server)
        .await;

    let client = reqwest::Client::new();
    let cache = aram_test_ddragon_cache();
    let rest_base = format!("{}/par_mcp", mock_server.uri());
    let mcp_url = format!("{}/par_mcp/mcp", mock_server.uri());

    let query = BuildQuery::new(39, QUEUE_ARAM)
        .with_endpoints(&rest_base, &mcp_url)
        .with_patch_48h_protection(false);

    let started = Instant::now();
    let build = resolve_recommended_build(&client, &query, &cache, None)
        .await
        .expect("Parallel REST + MCP depth build should succeed");
    let elapsed = started.elapsed();

    assert!(
        build.item_blocks[3].item_ids.contains(&3053),
        "Speculative MCP depth item 3053 should merge into final build"
    );
    assert!(
        elapsed < Duration::from_millis(520),
        "REST (300ms) and MCP depth (300ms) took {:?}; expected concurrent execution (< 520ms)",
        elapsed
    );
}

#[tokio::test]
async fn test_aram_tier_fallback_discards_speculative_mcp_depth_and_refetches_for_all_tier() {
    let mock_server = MockServer::start().await;

    Mock::given(method("GET"))
        .and(path("/par_aram_tier/global/champions/ranked/versions"))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
            "data": ["16.22"]
        })))
        .mount(&mock_server)
        .await;

    Mock::given(method("GET"))
        .and(path("/par_aram_tier/global/champions/aram/39/none"))
        .and(query_param("tier", "emerald_plus"))
        .and(query_param("version", "16.22"))
        .respond_with(
            ResponseTemplate::new(200)
                .set_body_json(aram_irelia_payload(45, [3153, 3078, 6333])),
        )
        .expect(1)
        .mount(&mock_server)
        .await;

    Mock::given(method("GET"))
        .and(path("/par_aram_tier/global/champions/aram/39/none"))
        .and(query_param("tier", "all"))
        .and(query_param("version", "16.22"))
        .respond_with(
            ResponseTemplate::new(200)
                .set_body_json(aram_irelia_payload(2100, [3153, 6610, 6333])),
        )
        .expect(1)
        .mount(&mock_server)
        .await;

    // Speculative MCP call for emerald_plus returns 3091 (must be discarded after tier fallback)
    Mock::given(method("POST"))
        .and(path("/par_aram_tier/mcp"))
        .and(body_partial_json(serde_json::json!({
            "params": { "arguments": { "tier": "emerald_plus" } }
        })))
        .respond_with(ResponseTemplate::new(200).set_body_json(mcp_depth_response(3091)))
        .expect(1)
        .mount(&mock_server)
        .await;

    // Refetched MCP call for tier=all returns 3053 (must be merged)
    Mock::given(method("POST"))
        .and(path("/par_aram_tier/mcp"))
        .and(body_partial_json(serde_json::json!({
            "params": { "arguments": { "tier": "all" } }
        })))
        .respond_with(ResponseTemplate::new(200).set_body_json(mcp_depth_response(3053)))
        .expect(1)
        .mount(&mock_server)
        .await;

    let client = reqwest::Client::new();
    let cache = aram_test_ddragon_cache();
    let rest_base = format!("{}/par_aram_tier", mock_server.uri());
    let mcp_url = format!("{}/par_aram_tier/mcp", mock_server.uri());

    let query = BuildQuery::new(39, QUEUE_ARAM)
        .with_filters(None, Some("emerald_plus"), None, None)
        .with_endpoints(&rest_base, &mcp_url)
        .with_patch_48h_protection(false);

    let build = resolve_recommended_build(&client, &query, &cache, None)
        .await
        .expect("ARAM tier fallback build should succeed");

    assert_eq!(build.active_tier, "all");
    assert!(
        build.item_blocks[3].item_ids.contains(&3053),
        "Refetched tier=all MCP depth item 3053 should be merged"
    );
    assert!(
        !build.item_blocks[3].item_ids.contains(&3091),
        "Speculative emerald_plus MCP depth item 3091 must be discarded"
    );
}
