use super::cache::{rehydrate_aram_augments, rehydrate_aram_names};
use super::*;
use crate::build_provider::cache::build_provider_caches;
use crate::models::{AramAugmentEntry, ArenaAugmentMetadata, ChampionMetadata};
use std::collections::HashMap;
use wiremock::matchers::{method, path};
use wiremock::{Mock, MockServer, ResponseTemplate};

const CDRAGON_AUG_PREFIX: &str = "https://raw.communitydragon.org/latest/plugins/rcp-be-lol-game-data/global/default/assets/ux/cherry/augments/icons/";

fn aug_meta(id: i32, name: &str, desc: &str, icon: &str, rarity: i32) -> ArenaAugmentMetadata {
    ArenaAugmentMetadata {
        id,
        name: name.to_string(),
        desc: desc.to_string(),
        icon_url: format!("{CDRAGON_AUG_PREFIX}{icon}"),
        rarity,
        ability_slot: None,
    }
}

fn champ_meta(id: i32, key: &str, name: &str) -> ChampionMetadata {
    ChampionMetadata {
        champion_id: id,
        key_name: key.to_string(),
        display_name: name.to_string(),
        icon_url: format!("https://ddragon.example/{key}.png"),
    }
}

fn test_ddragon() -> DataDragonCache {
    DataDragonCache {
        version: "16.22.1".to_string(),
        champions: HashMap::from([
            (4, champ_meta(4, "TwistedFate", "Twisted Fate")),
            (50, champ_meta(50, "Swain", "Swain")),
            (62, champ_meta(62, "MonkeyKing", "Wukong")),
            (103, champ_meta(103, "Ahri", "Ahri")),
        ]),
        arena_augments: HashMap::from([
            (
                1030,
                aug_meta(
                    1030,
                    "Eureca",
                    "Recebe 20/30/45% do Poder de Habilidade.",
                    "eureka_small.png",
                    8,
                ),
            ),
            (1032, aug_meta(1032, "Carrasco", "Dano bônus.", "executioner_small.png", 4)),
            (1050, aug_meta(1050, "Carta Fantasma A", "", "ghost_a.png", 1)),
            (
                1074,
                aug_meta(1074, "Raio Encolhedor", "", "shrinkray_small.png", 4),
            ),
            (1341, aug_meta(1341, "Carta Fantasma B", "", "ghost_b.png", 1)),
            (1374, aug_meta(1374, "Carta Fantasma C", "", "ghost_c.png", 4)),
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
            (3075, aug_meta(3075, "Coice", "", "recoil_small.png", 4)),
            (3176, aug_meta(3176, "", "", "pentakill_small.png", 4)),
        ]),
        ..Default::default()
    }
}

fn html_single_augment_response(id: i32, tier: i32, desc: &str) -> String {
    let inner = format!(
        r#"6c:["$","$L6d",null,{{"data":[{{"id":{id},"name":"Coice","tier":{tier},"performance":99.62,"popular":3.8,"desc":{}}}]}}]"#,
        serde_json::to_string(desc).unwrap()
    );
    format!(
        r#"<html><script>self.__next_f.push([1,{}])</script></html>"#,
        serde_json::to_string(&inner).unwrap()
    )
}

#[test]
fn test_aram_mayhem_augments_web_base_and_canonical_slug_resolution() {
    assert_eq!(
        aram_mayhem_augments_web_base(AppLocale::PtBr),
        "https://op.gg/pt/lol/modes/aram-mayhem"
    );
    assert_eq!(
        aram_mayhem_augments_web_base(AppLocale::EnUs),
        "https://op.gg/lol/modes/aram-mayhem"
    );
    let dd = test_ddragon();
    assert_eq!(resolve_canonical_champion_slug("Wukong", &dd), "monkeyking");
    assert_eq!(resolve_canonical_champion_slug("62", &dd), "monkeyking");
    assert_eq!(resolve_canonical_champion_slug("Twisted Fate", &dd), "twistedfate");
    assert_eq!(resolve_canonical_champion_slug("Mel", &dd), "mel");
}

#[test]
fn test_parse_classic_aram_champions_sorts_by_rank_and_normalizes_rates() {
    let json = serde_json::json!({
        "data": [
            { "id": 4, "average_stats": { "win_rate": 0.522, "pick_rate": 0.078, "tier": 2, "rank": 16 } },
            { "id": 50, "average_stats": { "win_rate": 0.633, "pick_rate": 0.091, "tier": 1, "rank": 1 } },
            { "id": 103, "average_stats": { "win_rate": 0.471, "pick_rate": 0.041, "tier": 5, "rank": 120 } }
        ]
    });
    let list = parse_classic_aram_champions(&json, &test_ddragon()).unwrap();
    assert_eq!(list.len(), 3);
    assert_eq!((list[0].id, list[0].rank, list[0].tier), (50, 1, 0));
    assert_eq!(list[0].name, "Swain");
    assert_eq!(list[0].win_rate, Some(63.3));
    assert_eq!(
        (list[1].id, list[1].key.as_str(), list[1].tier),
        (4, "twistedfate", 1)
    );
    assert_eq!((list[2].id, list[2].rank, list[2].tier), (103, 120, 4));
}

#[test]
fn test_parse_aram_mayhem_champions_from_next_f_html_normalizes_tiers() {
    let inner = r#"1a:["$","$L32",null,{"champions":[{"key":"ahri","name":"Ahri","image_url":"https://img/Ahri.png","champion_id":103,"id":103,"tier":2,"rank":14},{"key":"twisted_fate_opgg","name":"Twisted Fate OPGG","image_url":"https://img/TF.png","champion_id":4,"id":4,"tier":1,"rank":1},{"key":"ashe","name":"Ashe","image_url":"https://img/Ashe.png","champion_id":22,"id":22,"tier":5,"rank":173}]}]"#;
    let html = format!(
        r#"<html><script>self.__next_f.push([1,{}])</script></html>"#,
        serde_json::to_string(inner).unwrap()
    );

    let list = parse_aram_mayhem_champions_html(&html, &test_ddragon()).unwrap();
    assert_eq!(list.len(), 3);
    assert_eq!((list[0].id, list[0].rank, list[0].tier), (4, 1, 0));
    assert_eq!(list[0].key, "twistedfate");
    assert_eq!(list[0].name, "Twisted Fate");
    assert_eq!(list[0].icon_url, "https://ddragon.example/TwistedFate.png");
    assert_eq!((list[1].id, list[1].rank, list[1].tier), (103, 14, 1));
    assert_eq!(list[1].icon_url, "https://ddragon.example/Ahri.png");
    assert_eq!((list[2].id, list[2].tier), (22, 4));
    assert_eq!(list[2].icon_url, "");
}

#[test]
fn test_rehydrate_aram_names_and_augments_preserve_desc_and_clean_icons() {
    let dd = test_ddragon();
    let mut champs = vec![
        AramChampionRank {
            id: 4,
            key: "twistedfate".to_string(),
            name: "Legacy Name".to_string(),
            icon_url: "https://legacy-cdn.example/champion/TwistedFate.png".to_string(),
            tier: 0,
            rank: 1,
            win_rate: None,
            pick_rate: None,
        },
        AramChampionRank {
            id: 999,
            key: "unknown".to_string(),
            name: "Unknown".to_string(),
            icon_url: "https://legacy-cdn.example/champion/Unknown.png".to_string(),
            tier: 3,
            rank: 99,
            win_rate: None,
            pick_rate: None,
        },
    ];
    rehydrate_aram_names(&mut champs, &dd);
    assert_eq!(champs[0].name, "Twisted Fate");
    assert_eq!(
        champs[0].icon_url,
        "https://ddragon.example/TwistedFate.png"
    );
    assert_eq!(champs[1].icon_url, "");

    let mut augs = vec![
        AramAugmentEntry {
            id: 3075, name: "Legacy".to_string(), tier: 0, rarity: Some(1),
            performance: 99.0, popular: 3.8,
            icon_url: "https://legacy-cdn.example/recoil.png".to_string(),
            desc: "Descrição preservada.".to_string(),
        },
        AramAugmentEntry {
            id: 3176, name: "Fortalece!".to_string(), tier: 0, rarity: None,
            performance: 86.7, popular: 1.89,
            icon_url: "https://legacy-cdn.example/pentakill.png".to_string(),
            desc: "Fortalecido".to_string(),
        },
        AramAugmentEntry {
            id: 3176, name: "Empower!".to_string(), tier: 0, rarity: None,
            performance: 86.7, popular: 1.89,
            icon_url: "https://legacy-cdn.example/pentakill.png".to_string(),
            desc: "Empowered".to_string(),
        },
        AramAugmentEntry {
            id: 3176, name: "   ".to_string(), tier: 0, rarity: None,
            performance: 86.7, popular: 1.89,
            icon_url: "https://legacy-cdn.example/pentakill.png".to_string(),
            desc: "Blank name dropped".to_string(),
        },
    ];
    rehydrate_aram_augments(&mut augs, &dd);
    assert_eq!(augs.len(), 3);
    assert_eq!((augs[0].name.as_str(), augs[0].rarity), ("Coice", Some(4)));
    assert!(augs[0].icon_url.starts_with("https://raw.communitydragon.org/"));
    assert_eq!(augs[0].desc, "Descrição preservada.");
    assert_eq!((augs[1].name.as_str(), augs[1].rarity), ("Fortalece!", Some(4)));
    assert!(augs[1].icon_url.ends_with("/pentakill_small.png"));
    assert_eq!((augs[2].name.as_str(), augs[2].rarity), ("Empower!", Some(4)));
}

#[test]
fn test_parse_aram_mayhem_augments_hydrates_assets_from_cdragon_and_falls_back_desc() {
    let inner = r#"6c:["$","$L6d",null,{"data":[{"id":1032,"tier":5,"performance":97.14,"popular":0},{"id":1050,"tier":5,"performance":40.0,"popular":0},{"id":1341,"name":null,"tier":5,"performance":41.0,"popular":0},{"id":1374,"name":"   ","tier":5,"performance":42.0,"popular":0},{"id":1033,"name":"Uncatalogued","tier":5,"performance":50.0,"popular":0,"smallIcon":"https://legacy-cdn.example/x.png","desc":"ignored"},{"id":1074,"tier":3,"performance":76.82,"popular":0.23,"name":"OPGG Wrong","smallIcon":"https://legacy-cdn.example/shrink.png","rarity":1,"desc":"<OnHit>Ao contato</OnHit><br />Reduz dano."},{"id":3075,"tier":0,"performance":99.62,"popular":3.8,"name":"OPGG Recoil","smallIcon":"https://legacy-cdn.example/recoil.png","rarity":1,"desc":"<font color='#F0C200'>?</font> causa dano."},{"id":3176,"tier":0,"performance":86.7,"popular":1.89,"name":"Fortalece!","desc":"","tooltip":"<evolve>Fortalecido </evolve>"},{"id":1030,"tier":0,"performance":94.69,"popular":3.24,"name":"OPGG Eureka","smallIcon":"https://legacy-cdn.example/eureka.png","rarity":1,"desc":"Recebe 30% do Poder de Habilidade."},{"id":2062,"tier":0,"performance":114.24,"popular":3.2,"name":"OPGG Echo","smallIcon":"https://legacy-cdn.example/echo.png","rarity":1,"desc":""}]}]"#;
    let html = format!(
        r#"<html><script>self.__next_f.push([1,{}])</script></html>"#,
        serde_json::to_string(inner).unwrap()
    );

    let augments =
        parse_aram_mayhem_augments_html_for_locale(&html, &test_ddragon(), AppLocale::PtBr)
            .unwrap();
    // Inactive Tier E ghost cards without `name` (1032/1050/1341/1374) are filtered out; 3176 is kept.
    assert_eq!(augments.len(), 5);
    assert!(!augments.iter().any(|a| matches!(a.id, 1032 | 1050 | 1341 | 1374)));
    assert_eq!((augments[0].id, augments[0].rarity), (3075, Some(4)));
    assert_eq!(augments[0].name, "Coice");
    assert_eq!(augments[0].desc, "Uma habilidade causa dano.");
    assert!(augments[0].icon_url.starts_with("https://raw.communitydragon.org/"));
    assert_eq!((augments[1].id, augments[1].rarity), (1030, Some(8)));
    assert_eq!(augments[1].name, "Eureca");
    assert_eq!(augments[1].desc, "Recebe 30% do Poder de Habilidade.");
    assert_eq!((augments[2].id, augments[2].rarity), (2062, Some(8)));
    assert_eq!(augments[2].name, "Conjuração Ecoante");
    assert_eq!(augments[2].desc, "Conjura duas vezes.");
    assert_eq!((augments[3].id, augments[3].name.as_str(), augments[3].rarity), (3176, "Fortalece!", Some(4)));
    assert_eq!(augments[3].desc, "Fortalecido");
    assert!(augments[3].icon_url.ends_with("/pentakill_small.png"));
    assert_eq!(augments[4].id, 1074);
    assert_eq!(augments[4].desc, "Ao contato Reduz dano.");
}

#[tokio::test]
async fn test_aram_augments_disk_cache_backfills_blank_desc_and_stale_while_error() {
    let dir = std::env::temp_dir().join(format!(
        "schumazgg_aram_augments_disk_{}",
        std::process::id()
    ));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();

    let mock_server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/pt/ahri/augments"))
        .respond_with(
            ResponseTemplate::new(200)
                .set_body_string(html_single_augment_response(3075, 0, "Dano extra.")),
        )
        .expect(1)
        .mount(&mock_server)
        .await;
    Mock::given(method("POST"))
        .and(path("/mcp"))
        .respond_with(ResponseTemplate::new(200))
        .expect(0)
        .mount(&mock_server)
        .await;

    let client = reqwest::Client::new();
    let dd = test_ddragon();
    let file_path = aram_augments_file_path(&dir, AppLocale::PtBr, "ahri");
    let blank_cache = vec![AramAugmentEntry {
        id: 3075,
        name: "Coice".to_string(),
        tier: 0,
        rarity: Some(4),
        performance: 99.62,
        popular: 3.8,
        icon_url: format!("{CDRAGON_AUG_PREFIX}recoil_small.png"),
        desc: String::new(),
    }];
    crate::storage::write_lz4_envelope(&file_path, "", &blank_cache).unwrap();

    let res1 = fetch_aram_mayhem_augments_with_endpoints_locale_and_dir(
        &client,
        "Ahri",
        &format!("{}/mcp", mock_server.uri()),
        &format!("{}/pt", mock_server.uri()),
        AppLocale::PtBr,
        &dd,
        Some(&dir),
    )
    .await
    .unwrap();
    assert_eq!(res1[0].name, "Coice");
    assert_eq!(res1[0].desc, "Dano extra.");

    build_provider_caches().aram_augments.clear_ram();
    let mut legacy = res1.clone();
    legacy[0].icon_url = "https://legacy-cdn.example/recoil.png".to_string();
    crate::storage::write_lz4_envelope_at(&file_path, "16.25", &legacy, 1).unwrap();

    let offline = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/pt/ahri/augments"))
        .respond_with(ResponseTemplate::new(503))
        .expect(1)
        .mount(&offline)
        .await;
    Mock::given(method("POST"))
        .and(path("/mcp"))
        .respond_with(ResponseTemplate::new(503))
        .expect(0)
        .mount(&offline)
        .await;

    let rescued = fetch_aram_mayhem_augments_with_endpoints_locale_and_dir(
        &client,
        "Ahri",
        &format!("{}/mcp", offline.uri()),
        &format!("{}/pt", offline.uri()),
        AppLocale::PtBr,
        &dd,
        Some(&dir),
    )
    .await
    .unwrap();
    assert_eq!(rescued[0].name, "Coice");
    assert_eq!(rescued[0].desc, "Dano extra.");
    assert!(
        rescued[0]
            .icon_url
            .starts_with("https://raw.communitydragon.org/")
    );
    let _ = std::fs::remove_dir_all(&dir);
}
