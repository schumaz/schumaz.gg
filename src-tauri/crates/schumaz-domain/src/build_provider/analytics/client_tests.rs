use super::*;
use wiremock::matchers::{method, path};
use wiremock::{Mock, MockServer, ResponseTemplate};

#[tokio::test]
async fn test_fetch_opgg_rest_uses_none_for_aram_ignoring_position() {
    let mock_server = MockServer::start().await;

    Mock::given(method("GET"))
        .and(path("/global/champions/aram/103/none"))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
            "data": { "ok": true }
        })))
        .expect(1)
        .mount(&mock_server)
        .await;

    let client = reqwest::Client::new();
    let base = mock_server.uri();
    let res = fetch_opgg_rest_champion_analysis_req(
        &client,
        &RestAnalysisRequest {
            rest_base: &base,
            region: "global",
            mode: "aram",
            champion_id: 103,
            position: Some("top"),
            tier: "emerald_plus",
            version: Some("16.22"),
        },
    )
    .await;

    assert!(res.is_ok(), "ARAM REST call should hit /aram/103/none");
    assert_eq!(res.unwrap()["data"]["ok"], serde_json::json!(true));
}

#[tokio::test]
async fn test_get_recommended_build_outcome_distinguishes_live_mcp_from_synthetic_fallback() {
    let mock_server = MockServer::start().await;

    Mock::given(method("POST"))
        .and(path("/mcp_ok"))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
            "jsonrpc": "2.0",
            "id": 1,
            "result": {
                "data": {
                    "win_rate": 52.1,
                    "pick_rate": 9.4,
                    "runes": {
                        "primary_style_id": 8100,
                        "sub_style_id": 8200,
                        "primary_perk_ids": [8112, 8126, 8138, 8135],
                        "sub_perk_ids": [8226, 8210],
                        "stat_shards": [5008, 5008, 5001]
                    },
                    "spells": [4, 14],
                    "items": {
                        "starters": [1056, 2003],
                        "core": [6655, 4645, 3089]
                    }
                }
            }
        })))
        .expect(1)
        .mount(&mock_server)
        .await;

    Mock::given(method("POST"))
        .and(path("/mcp_fail"))
        .respond_with(ResponseTemplate::new(404))
        .expect(1)
        .mount(&mock_server)
        .await;

    let mut champions = std::collections::HashMap::new();
    champions.insert(
        103,
        crate::models::ChampionMetadata {
            champion_id: 103,
            key_name: "Ahri".to_string(),
            display_name: "Ahri".to_string(),
            icon_url: "https://example.com/ahri.png".to_string(),
        },
    );
    let cache = DataDragonCache {
        version: "16.22.1".to_string(),
        champions,
        ..Default::default()
    };

    let client = reqwest::Client::new();
    let ok_url = format!("{}/mcp_ok", mock_server.uri());
    let fail_url = format!("{}/mcp_fail", mock_server.uri());

    let fetched = get_recommended_build_with_endpoint_outcome(&client, &ok_url, 103, 420, &cache)
        .await;
    assert!(
        matches!(fetched, McpBuildOutcome::Fetched(ref b) if b.primary_style_id == 8100 && b.spell2_id == 14),
        "valid MCP payload must return McpBuildOutcome::Fetched"
    );

    let fallback =
        get_recommended_build_with_endpoint_outcome(&client, &fail_url, 103, 420, &cache).await;
    assert!(
        matches!(fallback, McpBuildOutcome::SyntheticFallback(ref b) if b.champion_id == 103),
        "failed MCP request must return McpBuildOutcome::SyntheticFallback"
    );
}
