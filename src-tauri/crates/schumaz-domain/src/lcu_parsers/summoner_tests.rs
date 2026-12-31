use super::*;

#[test]
fn test_parse_valid_current_summoner_json() {
    // Real fixture from /lol-summoner/v1/current-summoner
    let fixture = r#"{
            "accountId": 123456789,
            "displayName": "Schuma",
            "gameName": "Schuma",
            "internalName": "schuma",
            "nameChangeFlag": false,
            "percentCompleteForNextLevel": 42,
            "profileIconId": 548,
            "puuid": "00000000-0000-0000-0000-000000000000",
            "rerollPoints": {
                "currentPoints": 250,
                "maxRolls": 2,
                "numberOfRolls": 1,
                "pointsCostToRoll": 250,
                "pointsToReroll": 250
            },
            "summonerId": 987654321,
            "summonerLevel": 350,
            "tagLine": "BR1",
            "unnamed": false,
            "xpSinceLastLevel": 1200,
            "xpUntilNextLevel": 2800
        }"#;

    let result = parse_summoner_info(fixture);
    assert!(result.is_ok());

    let summoner = result.unwrap();
    assert_eq!(summoner.summoner_id, 987654321);
    assert_eq!(summoner.game_name, "Schuma");
    assert_eq!(summoner.tag_line, "BR1");
    assert_eq!(summoner.summoner_level, 350);
    assert_eq!(summoner.profile_icon_id, 548);
}

#[test]
fn test_parse_summoner_fallback_to_display_name() {
    let fixture = r#"{
            "accountId": 123456789,
            "displayName": "LegacyPlayer",
            "gameName": "",
            "profileIconId": 29,
            "summonerId": 11223344,
            "summonerLevel": 45,
            "tagLine": "EUW"
        }"#;

    let result = parse_summoner_info(fixture);
    assert!(result.is_ok());

    let summoner = result.unwrap();
    assert_eq!(summoner.game_name, "LegacyPlayer");
    assert_eq!(summoner.summoner_id, 11223344);
    assert_eq!(summoner.summoner_level, 45);
}

#[test]
fn test_parse_invalid_or_incomplete_json_returns_err() {
    // Simulating error response when client is not authenticated / 404
    let fixture = r#"{
            "errorCode": "RESOURCE_NOT_FOUND",
            "httpStatus": 404,
            "message": "Summoner not found"
        }"#;

    let result = parse_summoner_info(fixture);
    assert!(result.is_err());
}

#[test]
fn test_parse_summoner_value_from_json_value() {
    let val = serde_json::json!({
        "summonerId": 55667788,
        "gameName": "Taker",
        "tagLine": "KR1",
        "displayName": "Taker",
        "summonerLevel": 600,
        "profileIconId": 123
    });

    let result = parse_summoner_value(&val);
    assert!(result.is_ok());

    let summoner = result.unwrap();
    assert_eq!(summoner.summoner_id, 55667788);
    assert_eq!(summoner.game_name, "Taker");
    assert_eq!(summoner.tag_line, "KR1");
    assert_eq!(summoner.summoner_level, 600);
    assert_eq!(summoner.profile_icon_id, 123);
}

#[test]
fn test_lcu_current_summoner_raw_deserializes_and_normalizes() {
    let valid_json = r#"{
        "summonerId": 987654321,
        "displayName": "Legacy",
        "gameName": "",
        "tagLine": "BR1",
        "summonerLevel": 350,
        "profileIconId": 548,
        "percentCompleteForNextLevel": 135,
        "puuid": "  test-puuid  "
    }"#;
    let raw: LcuCurrentSummonerRaw = serde_json::from_str(valid_json).unwrap();
    let (info, puuid) = raw.into_summoner_with_puuid();
    assert_eq!(info.summoner_id, 987654321);
    assert_eq!(info.game_name, "Legacy");
    assert_eq!(info.tag_line, "BR1");
    assert_eq!(info.summoner_level, 350);
    assert_eq!(info.profile_icon_id, 548);
    assert_eq!(info.percent_complete_for_next_level, 100);
    assert_eq!(puuid.as_deref(), Some("test-puuid"));

    let blank_puuid_json = r#"{
        "summonerId": 1,
        "gameName": "Player",
        "summonerLevel": 10,
        "profileIconId": 1,
        "puuid": "   "
    }"#;
    let raw_blank: LcuCurrentSummonerRaw = serde_json::from_str(blank_puuid_json).unwrap();
    let (info_blank, puuid_blank) = raw_blank.into_summoner_with_puuid();
    assert_eq!(info_blank.game_name, "Player");
    assert_eq!(puuid_blank, None);

    let err_json = r#"{"errorCode":"RESOURCE_NOT_FOUND","httpStatus":404}"#;
    assert!(serde_json::from_str::<LcuCurrentSummonerRaw>(err_json).is_err());
}

#[test]
fn test_build_match_history_page_endpoint_builds_inclusive_windows_and_clamps() {
    assert_eq!(
        build_match_history_page_endpoint(0, 9),
        "/lol-match-history/v1/products/lol/current-summoner/matches?begIndex=0&endIndex=9"
    );
    assert_eq!(
        build_match_history_page_endpoint(10, 19),
        "/lol-match-history/v1/products/lol/current-summoner/matches?begIndex=10&endIndex=19"
    );
    assert_eq!(
        build_match_history_page_endpoint(20, 29),
        "/lol-match-history/v1/products/lol/current-summoner/matches?begIndex=20&endIndex=29"
    );
    assert_eq!(
        build_match_history_page_endpoint(15, 5),
        "/lol-match-history/v1/products/lol/current-summoner/matches?begIndex=15&endIndex=15"
    );
}

#[test]
fn test_build_match_details_endpoint_formats_game_id() {
    assert_eq!(
        build_match_details_endpoint(5500123456),
        "/lol-match-history/v1/games/5500123456"
    );
}

#[test]
fn test_build_champion_mastery_endpoints_prioritizes_full_catalog_before_top3() {
    let with_puuid = build_champion_mastery_endpoints(12345, Some("  test-puuid  "));
    assert_eq!(
        with_puuid,
        vec![
            "/lol-champion-mastery/v1/local-player/champion-masteries",
            "/lol-champion-mastery/v1/test-puuid/champion-masteries",
            "/lol-champion-mastery/v1/test-puuid/champion-mastery",
            "/lol-champion-mastery/v1/local-player/champion-mastery",
            "/lol-collections/v1/inventories/12345/champion-mastery",
            "/lol-collections/v1/inventories/test-puuid/champion-mastery",
            "/lol-collections/v1/inventories/12345/champion-mastery/top?limit=3",
        ]
    );

    let without_ids = build_champion_mastery_endpoints(0, Some("   "));
    assert_eq!(
        without_ids,
        vec![
            "/lol-champion-mastery/v1/local-player/champion-masteries",
            "/lol-champion-mastery/v1/local-player/champion-mastery",
        ]
    );
}
