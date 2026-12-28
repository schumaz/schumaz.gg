use super::*;
use wiremock::matchers::{method, path};
use wiremock::{Mock, MockServer, ResponseTemplate};

#[test]
fn test_parse_opgg_champion_positions_ranking_and_select_most_played_lane() {
    let json = serde_json::json!({
        "data": [
            {
                "id": 157, // Yasuo
                "positions": [
                    { "name": "MID", "stats": { "play": 57307, "role_rate": 0.60 } },
                    { "name": "TOP", "stats": { "play": 22898, "role_rate": 0.24 } },
                    { "name": "ADC", "stats": { "play": 14609, "role_rate": 0.15 } }
                ]
            },
            {
                "id": 79, // Gragas
                "positions": [
                    { "name": "MID", "stats": { "play": 3491, "role_rate": 0.12 } },
                    { "name": "TOP", "stats": { "play": 16785, "role_rate": 0.60 } },
                    { "name": "JUNGLE", "stats": { "play": 5731, "role_rate": 0.20 } }
                ]
            },
            {
                "id": 147, // Seraphine
                "positions": [
                    { "name": "SUPPORT", "stats": { "play": 44180, "role_rate": 0.91 } }
                ]
            }
        ]
    });

    let map = parse_opgg_champion_positions_ranking(&json);
    assert_eq!(map.len(), 3);

    let yasuo_pos = map.get(&157).unwrap();
    assert_eq!(select_most_played_lane(yasuo_pos), Some("mid"));

    let gragas_pos = map.get(&79).unwrap();
    assert_eq!(select_most_played_lane(gragas_pos), Some("top"));

    let sera_pos = map.get(&147).unwrap();
    assert_eq!(select_most_played_lane(sera_pos), Some("support"));
}

#[tokio::test]
async fn test_resolve_champion_most_played_lane_cached() {
    let champ_id = 99999;
    let positions = vec![
        OpggPositionInfo {
            name: "TOP".to_string(),
            play: 100,
            role_rate: 0.1,
        },
        OpggPositionInfo {
            name: "ADC".to_string(),
            play: 9500,
            role_rate: 0.9,
        },
    ];

    let mut inner_map = HashMap::new();
    inner_map.insert(champ_id, positions);

    let cache_key = positions_cache_key(OPGG_REST_API_BASE, "global", "emerald_plus", Some("test_v1"));
    build_provider_caches()
        .positions
        .insert_ram(cache_key, "test_v1", Arc::new(inner_map));

    let dummy_client = reqwest::Client::new();
    let resolved = resolve_champion_most_played_lane(
        &dummy_client,
        champ_id,
        "global",
        "emerald_plus",
        Some("test_v1"),
    )
    .await;

    assert_eq!(resolved, Ok("adc".to_string()));
}

#[tokio::test]
async fn test_positions_disk_cache_and_stale_while_error() {
    let dir =
        std::env::temp_dir().join(format!("schumazgg_positions_cache_{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();

    let mock_server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/global/champions/ranked"))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
            "data": [
                { "id": 103, "positions": [{ "name": "MID", "stats": { "play": 50000, "role_rate": 0.9 } }] }
            ]
        })))
        .expect(1)
        .mount(&mock_server)
        .await;

    let client = reqwest::Client::new();
    let lane = resolve_champion_most_played_lane_with_base_and_dir(
        &client,
        &mock_server.uri(),
        103,
        "global",
        "emerald_plus",
        Some("16.25"),
        Some(&dir),
    )
    .await
    .unwrap();
    assert_eq!(lane, "mid");
    assert!(positions_file_path(&dir, "global", "emerald_plus", Some("16.25")).exists());

    // Clear RAM and test expired disk envelope with offline server -> Stale-While-Error rescues!
    build_provider_caches().positions.clear_ram();
    let disk_file = positions_file_path(&dir, "global", "emerald_plus", Some("16.25"));
    let env = crate::storage::read_lz4_envelope::<ChampionPositionsMap>(&disk_file).unwrap();
    crate::storage::write_lz4_envelope_at(&disk_file, "16.25", &env.payload, 1).unwrap();

    let offline = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/global/champions/ranked"))
        .respond_with(ResponseTemplate::new(503))
        .mount(&offline)
        .await;

    let local_cache = TieredCache::new();
    let rescued = fetch_champion_positions_map_in(
        &local_cache,
        &client,
        &offline.uri(),
        "global",
        "emerald_plus",
        Some("16.25"),
        Some(&dir),
        POSITIONS_CACHE_TTL,
    )
    .await
    .unwrap();
    assert_eq!(select_most_played_lane(&rescued[&103]), Some("mid"));

    // Stale-while-error fallback must cap RAM retention to ~45s instead of infinite/normal TTL.
    let offline_key = positions_cache_key(&offline.uri(), "global", "emerald_plus", Some("16.25"));
    let ram_entry = local_cache
        .get_ram(&offline_key, Some(POSITIONS_CACHE_TTL))
        .expect("stale positions inserted into RAM");
    assert_eq!(ram_entry.max_ttl, Some(STALE_FALLBACK_RAM_TTL));
    assert_eq!(STALE_FALLBACK_RAM_TTL, Duration::from_secs(45));

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn test_extract_lane_champion_roster_keeps_primary_and_flex_and_drops_off_role() {
    let json = serde_json::json!({
        "data": [
            { "id": 103, "positions": [{ "name": "MID", "stats": { "play": 80000, "role_rate": 0.96 } }] },
            { "id": 39, "positions": [
                { "name": "TOP", "stats": { "play": 62000, "role_rate": 0.63 } },
                { "name": "MID", "stats": { "play": 35000, "role_rate": 0.354 } }
            ]},
            { "id": 950, "positions": [
                { "name": "JUNGLE", "stats": { "play": 69000, "role_rate": 0.798 } },
                { "name": "MID", "stats": { "play": 12000, "role_rate": 0.139 } }
            ]},
            { "id": 54, "positions": [
                { "name": "TOP", "stats": { "play": 94000, "role_rate": 0.802 } },
                { "name": "MID", "stats": { "play": 9400, "role_rate": 0.081 } }
            ]}
        ]
    });
    let map = parse_opgg_champion_positions_ranking(&json);
    let mid_roster = extract_lane_champion_roster(&map, "mid");
    assert!(mid_roster.contains(&103));
    assert!(mid_roster.contains(&39)); // flex 35.4% >= 25%
    assert!(!mid_roster.contains(&950)); // off-role 13.9%
    assert!(!mid_roster.contains(&54)); // off-role 8.1%

    let top_roster = extract_lane_champion_roster(&map, "top");
    assert!(top_roster.contains(&39));
    assert!(top_roster.contains(&54));
    assert!(!top_roster.contains(&103));
}

#[tokio::test]
async fn test_positions_ram_cache_expires_after_ttl_and_refetches() {
    let mock_server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/positions_ttl/global/champions/ranked"))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
            "data": [
                { "id": 103, "positions": [{ "name": "MID", "stats": { "play": 60000, "role_rate": 0.92 } }] }
            ]
        })))
        .expect(1)
        .mount(&mock_server)
        .await;

    let cache = TieredCache::new();
    let base = format!("{}/positions_ttl", mock_server.uri());
    let cache_key = positions_cache_key(&base, "global", "emerald_plus", None);
    let mut stale_ram = HashMap::new();
    stale_ram.insert(
        103,
        vec![OpggPositionInfo {
            name: "TOP".to_string(),
            play: 1000,
            role_rate: 0.8,
        }],
    );
    cache.insert_ram(cache_key.clone(), "", Arc::new(stale_ram));

    let client = reqwest::Client::new();

    // 1. Fresh RAM entry is returned with 0 network calls and shares the same Arc.
    let cached = fetch_champion_positions_map_in(
        &cache, &client, &base, "global", "emerald_plus", None, None, POSITIONS_CACHE_TTL,
    )
    .await
    .unwrap();
    let cached_again = fetch_champion_positions_map_in(
        &cache, &client, &base, "global", "emerald_plus", None, None, POSITIONS_CACHE_TTL,
    )
    .await
    .unwrap();
    assert!(Arc::ptr_eq(&cached, &cached_again));
    assert_eq!(select_most_played_lane(&cached[&103]), Some("top"));

    // 2. Expired RAM entry refreshes from network (expect(1)) and updates RAM without stale cap.
    let refreshed = fetch_champion_positions_map_in(
        &cache, &client, &base, "global", "emerald_plus", None, None, Duration::ZERO,
    )
    .await
    .unwrap();
    assert_eq!(select_most_played_lane(&refreshed[&103]), Some("mid"));
    let ram_entry = cache
        .get_ram(&cache_key, Some(POSITIONS_CACHE_TTL))
        .expect("refreshed positions stored in RAM");
    assert_eq!(ram_entry.max_ttl, None);
}
