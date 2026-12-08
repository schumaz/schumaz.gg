use super::super::augments::{AramAugmentsQuery, fetch_aram_mayhem_augments_internal};
use super::*;
use crate::models::{ArenaAugmentMetadata, ChampionMetadata};
use std::collections::HashMap;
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

fn make_dd() -> DataDragonCache {
    DataDragonCache {
        version: "16.25.1".to_string(),
        champions: HashMap::from([
            (
                4,
                ChampionMetadata {
                    champion_id: 4,
                    key_name: "TwistedFate".to_string(),
                    display_name: "Twisted Fate".to_string(),
                    icon_url:
                        "https://ddragon.leagueoflegends.com/cdn/16.25.1/img/champion/TwistedFate.png"
                            .to_string(),
                },
            ),
            (
                62,
                ChampionMetadata {
                    champion_id: 62,
                    key_name: "MonkeyKing".to_string(),
                    display_name: "Wukong".to_string(),
                    icon_url:
                        "https://ddragon.leagueoflegends.com/cdn/16.25.1/img/champion/MonkeyKing.png"
                            .to_string(),
                },
            ),
        ]),
        arena_augments: HashMap::from([
            (1050, aug_meta(1050, "Ghost Card", "Removed.", "ghost_small.png", 1)),
            (
                1074,
                aug_meta(1074, "Raio Encolhedor", "", "shrinkray_small.png", 4),
            ),
            (
                2062,
                aug_meta(
                    2062,
                    "Conjuração Ecoante",
                    "Conjura duas vezes.",
                    "echo_small.png",
                    8,
                ),
            ),
            (
                1030,
                aug_meta(
                    1030,
                    "Eureca",
                    "Recebe Aceleração de Habilidade equivalente a 20/30/45% do Poder de Habilidade.",
                    "eureka_small.png",
                    8,
                ),
            ),
            (3075, aug_meta(3075, "Coice", "", "recoil_small.png", 4)),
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

#[test]
fn test_resolve_champion_id_for_aram_handles_key_display_and_numeric() {
    let dd = make_dd();
    assert_eq!(resolve_champion_id_for_aram("Twisted Fate", &dd), Some(4));
    assert_eq!(resolve_champion_id_for_aram("TwistedFate", &dd), Some(4));
    assert_eq!(resolve_champion_id_for_aram("twistedfate", &dd), Some(4));
    assert_eq!(resolve_champion_id_for_aram("Wukong", &dd), Some(62));
    assert_eq!(resolve_champion_id_for_aram("monkeyking", &dd), Some(62));
    assert_eq!(resolve_champion_id_for_aram("4", &dd), Some(4));
    assert_eq!(resolve_champion_id_for_aram("unknownchamp", &dd), None);
    assert_eq!(resolve_champion_id_for_aram("", &dd), None);
}

#[test]
fn test_parse_mcp_augments_dsl_handles_commas_parens_quotes_and_cdragon_hydration() {
    let dsl = r#"class LolListAramAugments: data
class Data: augments
class Augment: id,name,desc,tier,performance,popular

LolListAramAugments(Data([Augment(1074,"OPGG Ignored Name","Ataques reduzem dano (15%), e aplicam \"efeito\" <OnHit>ao contato</OnHit>.",3,79.754,0.224),Augment(1030,"Eureca","Recebe Aceleração de Habilidade equivalente a 30% do Poder de Habilidade.",1,94.69,3.24),Augment(2062,"Ignored","",4,91.2,0.15),Augment(9999,"Uncatalogued","ignored",3,50.0,0.1)]))"#;

    let dd = make_dd();
    let mut res = parse_aram_mayhem_augments_mcp_for_locale(
        &mcp_text_response(dsl),
        &dd,
        AppLocale::PtBr,
    )
    .unwrap();

    assert_eq!(res.len(), 3);
    // Eureca (id 1030, tier 1): ARAM Mayhem desc (30%) overrides Arena CDragon fallback (20/30/45%)
    assert_eq!((res[0].id, res[0].tier, res[0].rarity), (1030, 1, Some(8)));
    assert_eq!(res[0].name, "Eureca");
    assert_eq!(
        res[0].desc,
        "Recebe Aceleração de Habilidade equivalente a 30% do Poder de Habilidade."
    );

    assert_eq!((res[1].id, res[1].tier, res[1].rarity), (1074, 3, Some(4)));
    assert_eq!(res[1].name, "Raio Encolhedor");
    assert_eq!((res[1].performance, res[1].popular), (79.75, 0.22));
    assert_eq!(
        res[1].desc,
        "Ataques reduzem dano (15%), e aplicam \"efeito\" ao contato."
    );
    assert!(res[1].icon_url.starts_with(CDRAGON_PREFIX));

    // Empty OP.GG desc/tooltip falls back to CDragon meta.desc
    assert_eq!((res[2].id, res[2].rarity), (2062, Some(8)));
    assert_eq!(res[2].name, "Conjuração Ecoante");
    assert_eq!(res[2].desc, "Conjura duas vezes.");

    // Cache rehydration preserves ARAM Mayhem desc (30%) without overwriting with Arena meta.desc
    crate::build_provider::analytics::aram::cache::rehydrate_aram_augments(&mut res, &dd);
    assert_eq!(
        res[0].desc,
        "Recebe Aceleração de Habilidade equivalente a 30% do Poder de Habilidade."
    );

    // Raw DSL parser preserves non-empty `name` field for active-catalog & fallback handling
    let raw = parse_mcp_augments_dsl(dsl);
    assert_eq!(raw[0].name.as_deref(), Some("OPGG Ignored Name"));
    assert_eq!(raw[1].name.as_deref(), Some("Eureca"));
}

#[test]
fn test_parse_mcp_augments_supports_json_payload_compact_dsl_and_rejects_errors() {
    let compact_dsl = "class Augment: id,tier,performance,popular\nLolListAramAugments(Data([Augment(2062,4,95.5,0.4)]))";
    let parsed_dsl = parse_aram_mayhem_augments_mcp_for_locale(
        &mcp_text_response(compact_dsl),
        &make_dd(),
        AppLocale::PtBr,
    )
    .unwrap();
    assert_eq!(
        (parsed_dsl.len(), parsed_dsl[0].id, parsed_dsl[0].tier),
        (1, 2062, 4)
    );

    let json_payload = serde_json::json!({
        "data": { "augments": [{ "id": 3075, "tier": 3, "performance": 88.4, "popular": 1.25 }] }
    });
    let parsed =
        parse_aram_mayhem_augments_mcp_for_locale(&json_payload, &make_dd(), AppLocale::PtBr)
            .unwrap();
    assert_eq!((parsed.len(), parsed[0].id), (1, 3075));

    let rpc_err = serde_json::json!({
        "jsonrpc": "2.0", "id": 1, "error": { "code": -32600, "message": "Invalid Request" }
    });
    assert!(
        parse_aram_mayhem_augments_mcp_for_locale(&rpc_err, &make_dd(), AppLocale::PtBr).is_err()
    );

    let tool_err = serde_json::json!({
        "jsonrpc": "2.0", "id": 1,
        "result": { "isError": true, "content": [{ "type": "text", "text": "boom" }] }
    });
    assert!(
        parse_aram_mayhem_augments_mcp_for_locale(&tool_err, &make_dd(), AppLocale::PtBr).is_err()
    );
}

#[tokio::test]
async fn test_fetch_aram_mayhem_augments_mcp_locale_cache_isolation() {
    let mock_server = MockServer::start().await;
    let pt_dsl = "class Augment: id,name,desc,tier,performance,popular\nLolListAramAugments(Data([Augment(3075,\"Coice\",\"Dano extra.\",0,99.6,3.8)]))";
    let en_dsl = "class Augment: id,name,desc,tier,performance,popular\nLolListAramAugments(Data([Augment(3075,\"Recoil\",\"Extra damage.\",0,99.6,3.8)]))";

    Mock::given(method("POST"))
        .and(path("/mcp_iso"))
        .and(body_string_contains("\"lang\":\"pt_BR\""))
        .and(body_string_contains(
            "data.augments[].{id,name,desc,tier,performance,popular}",
        ))
        .respond_with(ResponseTemplate::new(200).set_body_json(mcp_text_response(pt_dsl)))
        .expect(1)
        .mount(&mock_server)
        .await;
    Mock::given(method("POST"))
        .and(path("/mcp_iso"))
        .and(body_string_contains("\"lang\":\"en_US\""))
        .and(body_string_contains(
            "data.augments[].{id,name,desc,tier,performance,popular}",
        ))
        .respond_with(ResponseTemplate::new(200).set_body_json(mcp_text_response(en_dsl)))
        .expect(1)
        .mount(&mock_server)
        .await;

    let client = reqwest::Client::new();
    let mcp_url = format!("{}/mcp_iso", mock_server.uri());
    let pt_web = format!("{}/pt", mock_server.uri());
    let en_web = format!("{}/en", mock_server.uri());
    let mut dd_en = make_dd();
    dd_en
        .arena_augments
        .insert(3075, aug_meta(3075, "Recoil", "", "recoil_small.png", 4));

    let pt = fetch_aram_mayhem_augments_internal(
        &client,
        &AramAugmentsQuery {
            champion_key: "Twisted Fate",
            mcp_endpoint: &mcp_url,
            web_base: &pt_web,
            meta_base: None,
            locale: AppLocale::PtBr,
            aram_dir: None,
            known_latest: None,
            html_fallback_enabled: false,
        },
        &make_dd(),
    )
    .await
    .unwrap();
    let en = fetch_aram_mayhem_augments_internal(
        &client,
        &AramAugmentsQuery {
            champion_key: "Twisted Fate",
            mcp_endpoint: &mcp_url,
            web_base: &en_web,
            meta_base: None,
            locale: AppLocale::EnUs,
            aram_dir: None,
            known_latest: None,
            html_fallback_enabled: false,
        },
        &dd_en,
    )
    .await
    .unwrap();

    assert_eq!(
        (pt[0].name.as_str(), pt[0].desc.as_str()),
        ("Coice", "Dano extra.")
    );
    assert_eq!(
        (en[0].name.as_str(), en[0].desc.as_str()),
        ("Recoil", "Extra damage.")
    );
}

#[test]
fn test_parse_mcp_augments_dsl_handles_unquoted_multibyte_utf8_safely() {
    let dsl = "Descrição em pt_BR — çãé 증강 🔥 \
        çAugment(9999,\"Identificador inválido\",3,50.0,0.1) \
        NãoAugment(9998,\"Prefixo alfanumérico\",3,50.0,0.1) \
        —Augment(1074,\"Dano çãé em área\",3,79.754,0.224) \
        🔥Augment(2062,\"증강 설명 (15%)\",4,91.2,0.15) \
        Texto final çãé — Augment(3075,\"Incompleto çãé";

    let parsed = parse_mcp_augments_dsl(dsl);
    assert_eq!(parsed.len(), 2);
    assert_eq!(
        (parsed[0].id, parsed[0].desc.as_deref()),
        (1074, Some("Dano çãé em área"))
    );
    assert_eq!(
        (parsed[1].id, parsed[1].desc.as_deref()),
        (2062, Some("증강 설명 (15%)"))
    );
}

#[test]
fn test_parse_mcp_augments_preserves_3176_and_filters_ghost_cards() {
    let json_payload = serde_json::json!({
        "data": {
            "augments": [
                { "id": 3176, "name": "Empower!", "desc": "Empowered.", "tier": 0, "performance": 92.4, "popular": 2.1 },
                { "id": 1074, "name": "Shrink Ray", "desc": "Reduces damage.", "tier": 3, "performance": 79.7, "popular": 0.3 },
                { "id": 1050, "name": null, "desc": "", "tier": 5, "performance": 40.0, "popular": 0.0 },
                { "id": 3075, "name": "   ", "desc": "", "tier": 5, "performance": 41.0, "popular": 0.0 }
            ]
        }
    });
    let mut parsed =
        parse_aram_mayhem_augments_mcp_for_locale(&json_payload, &make_dd(), AppLocale::EnUs)
            .unwrap();
    assert_eq!(parsed.len(), 2);
    assert!(!parsed.iter().any(|a| a.id == 1050 || a.id == 3075));
    assert_eq!((parsed[0].id, parsed[0].name.as_str(), parsed[0].rarity), (3176, "Empower!", Some(4)));
    assert!(parsed[0].icon_url.ends_with("/pentakill_small.png"));
    assert_eq!((parsed[1].id, parsed[1].name.as_str()), (1074, "Raio Encolhedor"));

    crate::build_provider::analytics::aram::cache::rehydrate_aram_augments(&mut parsed, &make_dd());
    assert_eq!((parsed[0].id, parsed[0].name.as_str(), parsed[0].rarity), (3176, "Empower!", Some(4)));
}
