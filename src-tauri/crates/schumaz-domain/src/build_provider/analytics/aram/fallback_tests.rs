use super::augments::{AramAugmentsQuery, fetch_aram_mayhem_augments_internal};
use super::cache::{aram_augments_cache_key, aram_augments_file_path, aram_tier_file_path};
use super::{AramTierQuery, fetch_aram_tier_list_internal};
use crate::build_provider::cache::build_provider_caches;
use crate::build_provider::models::DataDragonCache;
use crate::models::{
    AppLocale, AramAugmentEntry, AramChampionRank, AramMode, ArenaAugmentMetadata, ChampionMetadata,
};
use std::collections::HashMap;
use std::time::Duration;
use wiremock::matchers::{body_string_contains, method, path};
use wiremock::{Mock, MockServer, ResponseTemplate};

const CDRAGON_PREFIX: &str = "https://raw.communitydragon.org/latest/plugins/rcp-be-lol-game-data/global/default/assets/ux/cherry/augments/icons/";

fn aug_meta(id: i32, name: &str, desc: &str, icon: &str, rarity: i32) -> ArenaAugmentMetadata {
    ArenaAugmentMetadata {
        id,
        name: name.to_string(),
        desc: desc.to_string(),
        icon_url: format!("{CDRAGON_PREFIX}{icon}"),
        rarity,
        ability_slot: None,
    }
}

fn champ_meta(id: i32, key: &str, display: &str) -> ChampionMetadata {
    ChampionMetadata {
        champion_id: id,
        key_name: key.to_string(),
        display_name: display.to_string(),
        icon_url: format!("https://ddragon.leagueoflegends.com/cdn/16.25.1/img/champion/{key}.png"),
    }
}

fn make_dd() -> DataDragonCache {
    DataDragonCache {
        version: "16.25.1".to_string(),
        champions: HashMap::from([
            (4, champ_meta(4, "TwistedFate", "Twisted Fate")),
            (62, champ_meta(62, "MonkeyKing", "Wukong")),
        ]),
        arena_augments: HashMap::from([
            (1030, aug_meta(1030, "Eureca", "Bonus AP.", "eureka_small.png", 8)),
            (1032, aug_meta(1032, "Carrasco", "Dano bônus.", "executioner_small.png", 4)),
            (1074, aug_meta(1074, "Raio Encolhedor", "", "shrinkray_small.png", 4)),
            (2062, aug_meta(2062, "Conjuração Ecoante", "Conjura duas vezes.", "echo_small.png", 8)),
            (3075, aug_meta(3075, "Coice", "Causa dano bônus.", "recoil_small.png", 4)),
            (3176, aug_meta(3176, "", "", "pentakill_small.png", 4)),
        ]),
        ..Default::default()
    }
}

fn mcp_text_response(text: &str) -> serde_json::Value {
    serde_json::json!({
        "jsonrpc": "2.0",
        "id": 1,
        "result": { "content": [{ "type": "text", "text": text }] }
    })
}

fn html_augments_response(raw_json_array: &str) -> String {
    let inner = format!(r#"6c:["$","$L6d",null,{{"data":{raw_json_array}}}]"#);
    format!(
        r#"<html><script>self.__next_f.push([1,{}])</script></html>"#,
        serde_json::to_string(&inner).unwrap()
    )
}

#[tokio::test]
async fn test_augments_html_primary_fetches_all_tiers_with_canonical_slug_and_falls_back_to_mcp() {
    let dd = make_dd();
    let client = reqwest::Client::new();
    let server = MockServer::start().await;
    let dir = std::env::temp_dir().join(format!("schumazgg_html_primary_{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();

    // 1. HTML RSC primary resolves canonical slug ("Wukong" -> "monkeyking") and returns all 6 tiers
    //    (S..E: 0..=5) in 1 single request with 0 MCP calls.
    let html_body = html_augments_response(
        r#"[{"id":3075,"name":"Coice","tier":0,"performance":99.6,"popular":3.8},{"id":3176,"name":"Fortalece!","tier":1,"performance":95.1,"popular":2.5,"desc":"Fortalecido."},{"id":1030,"name":"Eureca","tier":2,"performance":90.2,"popular":1.9},{"id":1074,"name":"Raio Encolhedor","tier":3,"performance":79.75,"popular":0.22,"desc":"HTML desc."},{"id":2062,"name":"Conjuração Ecoante","tier":4,"performance":72.0,"popular":0.15},{"id":1032,"name":"Carrasco","tier":5,"performance":60.0,"popular":0.05}]"#,
    );
    Mock::given(method("GET")).and(path("/html_primary/monkeyking/augments"))
        .respond_with(ResponseTemplate::new(200).set_body_string(html_body)).expect(1).mount(&server).await;
    Mock::given(method("POST")).and(path("/mcp_unused"))
        .respond_with(ResponseTemplate::new(200)).expect(0).mount(&server).await;

    let (mcp_unused_url, html_primary_url) = (
        format!("{}/mcp_unused", server.uri()),
        format!("{}/html_primary", server.uri()),
    );
    let primary_query = AramAugmentsQuery {
        champion_key: "Wukong", mcp_endpoint: &mcp_unused_url, web_base: &html_primary_url, meta_base: None,
        locale: AppLocale::PtBr, aram_dir: Some(&dir), known_latest: Some("16.25"),
        html_fallback_enabled: true,
    };

    let full = fetch_aram_mayhem_augments_internal(&client, &primary_query, &dd).await.unwrap();
    assert_eq!(full.iter().map(|a| a.tier).collect::<Vec<_>>(), vec![0, 1, 2, 3, 4, 5]);
    assert_eq!((full[1].id, full[1].name.as_str()), (3176, "Fortalece!"));
    let disk_env = crate::storage::read_lz4_envelope::<Vec<AramAugmentEntry>>(
        &aram_augments_file_path(&dir, AppLocale::PtBr, "monkeyking"),
    )
    .unwrap();
    assert_eq!(disk_env.payload.len(), 6);

    // 2. When HTML primary returns 503 and there is no disk cache, falls back to MCP without
    //    persisting the degraded payload (tier >= 3) to disk (72h) or RAM.
    let mcp_dsl = "class Augment: id,name,desc,tier,performance,popular\nLolListAramAugments(Data([Augment(1074,\"Raio Encolhedor\",\"MCP desc.\",3,79.75,0.22)]))";
    Mock::given(method("GET")).and(path("/html_down/twistedfate/augments"))
        .respond_with(ResponseTemplate::new(503)).expect(1).mount(&server).await;
    Mock::given(method("POST")).and(path("/mcp_fallback"))
        .and(body_string_contains("lol_list_aram_augments"))
        .and(body_string_contains("\"champion_id\":4"))
        .and(body_string_contains("\"lang\":\"pt_BR\""))
        .and(body_string_contains("data.augments[].{id,name,desc,tier,performance,popular}"))
        .respond_with(ResponseTemplate::new(200).set_body_json(mcp_text_response(mcp_dsl)))
        .expect(1).mount(&server).await;

    let dir_fb = dir.join("fallback");
    std::fs::create_dir_all(&dir_fb).unwrap();
    let (mcp_fb_url, html_down_url) = (
        format!("{}/mcp_fallback", server.uri()),
        format!("{}/html_down", server.uri()),
    );
    let fb_query = AramAugmentsQuery {
        champion_key: "Twisted Fate", mcp_endpoint: &mcp_fb_url, web_base: &html_down_url, meta_base: None,
        locale: AppLocale::PtBr, aram_dir: Some(&dir_fb), known_latest: Some("16.25"),
        html_fallback_enabled: true,
    };
    let fallback = fetch_aram_mayhem_augments_internal(&client, &fb_query, &dd).await.unwrap();
    assert_eq!((fallback.len(), fallback[0].id, fallback[0].tier), (1, 1074, 3));
    assert!(!aram_augments_file_path(&dir_fb, AppLocale::PtBr, "twistedfate").exists());
    let fb_key = aram_augments_cache_key(AppLocale::PtBr, &mcp_fb_url, &html_down_url, "twistedfate");
    assert!(build_provider_caches().aram_augments.get_ram(&fb_key, None).is_none());
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn test_augments_mcp_only_switch_and_stale_before_mcp_fallback() {
    let dd = make_dd();
    let client = reqwest::Client::new();
    let server = MockServer::start().await;

    // 1. html_fallback_enabled == false -> pure MCP (0 HTML requests).
    let mcp_dsl = "class Augment: id,name,desc,tier,performance,popular\nLolListAramAugments(Data([Augment(1074,\"Raio Encolhedor\",\"MCP desc.\",3,79.75,0.22)]))";
    Mock::given(method("POST"))
        .and(path("/mcp_no_html"))
        .respond_with(ResponseTemplate::new(200).set_body_json(mcp_text_response(mcp_dsl)))
        .expect(1)
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .and(path("/html_forbidden/twistedfate/augments"))
        .respond_with(ResponseTemplate::new(200))
        .expect(0)
        .mount(&server)
        .await;

    let mcp_no_html = format!("{}/mcp_no_html", server.uri());
    let html_forbidden = format!("{}/html_forbidden", server.uri());
    let pure_mcp = fetch_aram_mayhem_augments_internal(
        &client,
        &AramAugmentsQuery {
            champion_key: "Twisted Fate", mcp_endpoint: &mcp_no_html, web_base: &html_forbidden, meta_base: None,
            locale: AppLocale::PtBr, aram_dir: None, known_latest: Some("16.25"),
            html_fallback_enabled: false,
        },
        &dd,
    )
    .await
    .unwrap();
    assert_eq!((pure_mcp.len(), pure_mcp[0].id), (1, 1074));

    // 2. Clean Stale-While-Error `.lz4` rescues BEFORE degraded MCP fallback (0 MCP requests).
    let dir = std::env::temp_dir().join(format!(
        "schumazgg_html_stale_before_mcp_{}",
        std::process::id()
    ));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();

    let stale_entries = vec![AramAugmentEntry {
        id: 2062,
        name: "Conjuração Ecoante".to_string(),
        tier: 0,
        rarity: Some(8),
        performance: 110.0,
        popular: 3.1,
        icon_url: format!("{CDRAGON_PREFIX}echo_small.png"),
        desc: "Conjura duas vezes.".to_string(),
    }];
    let aug_path = aram_augments_file_path(&dir, AppLocale::PtBr, "twistedfate");
    crate::storage::write_lz4_envelope_at(&aug_path, "16.24", &stale_entries, 1).unwrap();

    Mock::given(method("GET"))
        .and(path("/html_down_stale/twistedfate/augments"))
        .respond_with(ResponseTemplate::new(503))
        .expect(1)
        .mount(&server)
        .await;
    Mock::given(method("POST"))
        .and(path("/mcp_forbidden"))
        .respond_with(ResponseTemplate::new(200))
        .expect(0)
        .mount(&server)
        .await;

    let html_down_stale = format!("{}/html_down_stale", server.uri());
    let mcp_forbidden = format!("{}/mcp_forbidden", server.uri());
    let rescued = fetch_aram_mayhem_augments_internal(
        &client,
        &AramAugmentsQuery {
            champion_key: "Twisted Fate", mcp_endpoint: &mcp_forbidden, web_base: &html_down_stale, meta_base: None,
            locale: AppLocale::PtBr, aram_dir: Some(&dir), known_latest: Some("16.25"),
            html_fallback_enabled: true,
        },
        &dd,
    )
    .await
    .unwrap();
    assert_eq!((rescued.len(), rescued[0].id), (1, 2062));
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn test_mayhem_tier_list_uses_rest_primary_and_isolates_html_fallback() {
    let dd = make_dd();
    let client = reqwest::Client::new();
    let server = MockServer::start().await;

    let rest_json = serde_json::json!({
        "data": [{ "id": 4, "average_stats": { "win_rate": 0.54, "pick_rate": 0.08, "tier": 1, "rank": 3 } }]
    });
    Mock::given(method("GET"))
        .and(path("/aram_rest_primary"))
        .respond_with(ResponseTemplate::new(200).set_body_json(rest_json))
        .expect(1)
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .and(path("/mayhem_html_unused"))
        .respond_with(ResponseTemplate::new(200))
        .expect(0)
        .mount(&server)
        .await;

    let rest_primary = format!("{}/aram_rest_primary", server.uri());
    let html_unused = format!("{}/mayhem_html_unused", server.uri());
    let primary = fetch_aram_tier_list_internal(
        &client,
        &AramTierQuery {
            mode: AramMode::AramMayhem, aram_rest_url: &rest_primary, mayhem_web_url: &html_unused,
            locale: AppLocale::PtBr, aram_dir: None, known_latest: Some("16.25"),
            html_fallback_enabled: true,
        },
        &dd,
    )
    .await
    .unwrap();
    assert_eq!((primary.len(), primary[0].id, primary[0].key.as_str()), (1, 4, "twistedfate"));

    Mock::given(method("GET"))
        .and(path("/aram_rest_down_off"))
        .respond_with(ResponseTemplate::new(503))
        .expect(1)
        .mount(&server)
        .await;
    let rest_down_off = format!("{}/aram_rest_down_off", server.uri());
    assert!(
        fetch_aram_tier_list_internal(
            &client,
            &AramTierQuery {
                mode: AramMode::AramMayhem, aram_rest_url: &rest_down_off, mayhem_web_url: &html_unused,
                locale: AppLocale::PtBr, aram_dir: None, known_latest: Some("16.25"),
                html_fallback_enabled: false,
            },
            &dd,
        )
        .await
        .is_err()
    );

    let html_tier = format!(
        r#"<html><script>self.__next_f.push([1,{}])</script></html>"#,
        serde_json::to_string(
            r#"1a:["$","$L32",null,{"champions":[{"key":"twisted_fate","name":"Twisted Fate","id":4,"tier":1,"rank":1}]}]"#
        )
        .unwrap()
    );
    Mock::given(method("GET"))
        .and(path("/aram_rest_down_on"))
        .respond_with(ResponseTemplate::new(503))
        .expect(1)
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .and(path("/mayhem_html_fallback"))
        .respond_with(ResponseTemplate::new(200).set_body_string(html_tier))
        .expect(1)
        .mount(&server)
        .await;

    let rest_down_on = format!("{}/aram_rest_down_on", server.uri());
    let html_fb = format!("{}/mayhem_html_fallback", server.uri());
    let fallback = fetch_aram_tier_list_internal(
        &client,
        &AramTierQuery {
            mode: AramMode::AramMayhem, aram_rest_url: &rest_down_on, mayhem_web_url: &html_fb,
            locale: AppLocale::PtBr, aram_dir: None, known_latest: Some("16.25"),
            html_fallback_enabled: true,
        },
        &dd,
    )
    .await
    .unwrap();
    assert_eq!((fallback.len(), fallback[0].id, fallback[0].tier), (1, 4, 0));
}

#[tokio::test]
async fn test_tier_list_coalesces_concurrent_disk_probe_and_stale_fallback() {
    let dir = std::env::temp_dir().join(format!("schumazgg_aram_coalesce_{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let (dd, client, server) = (make_dd(), reqwest::Client::new(), MockServer::start().await);
    let stale_tier = vec![AramChampionRank {
        id: 4, key: "twistedfate".to_string(), name: "Old".to_string(), icon_url: String::new(),
        tier: 0, rank: 1, win_rate: Some(53.0), pick_rate: Some(5.0),
    }];
    crate::storage::write_lz4_envelope_at(
        &aram_tier_file_path(&dir, AramMode::Aram, AppLocale::PtBr), "16.24", &stale_tier, 1,
    ).unwrap();
    Mock::given(method("GET")).and(path("/aram_coalesce_down"))
        .respond_with(ResponseTemplate::new(503).set_delay(Duration::from_millis(40)))
        .expect(1).mount(&server).await;
    let (rest_url, unused_html) = (format!("{}/aram_coalesce_down", server.uri()), format!("{}/u", server.uri()));
    let query = AramTierQuery {
        mode: AramMode::Aram, aram_rest_url: &rest_url, mayhem_web_url: &unused_html,
        locale: AppLocale::PtBr, aram_dir: Some(&dir), known_latest: Some("16.25"), html_fallback_enabled: false,
    };
    let (res_a, res_b) = tokio::join!(fetch_aram_tier_list_internal(&client, &query, &dd), fetch_aram_tier_list_internal(&client, &query, &dd));
    assert_eq!((res_a.unwrap()[0].name.as_str(), res_b.unwrap()[0].name.as_str()), ("Twisted Fate", "Twisted Fate"));
    let _ = std::fs::remove_dir_all(&dir);
}
