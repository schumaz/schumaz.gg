use super::super::augments::{AramAugmentsQuery, fetch_aram_mayhem_augments_internal};
use super::super::cache::aram_augments_file_path;
use super::super::html_extract::{
    clean_augment_description_with_context, has_unresolved_augment_placeholder,
};
use super::super::parsers::parse_aram_mayhem_augments_html_with_meta;
use super::*;
use crate::build_provider::cache::build_provider_caches;
use crate::models::ArenaAugmentMetadata;
use wiremock::matchers::{method, path, query_param};
use wiremock::{Mock, MockServer, ResponseTemplate};

fn aug_meta(id: i32, name: &str, desc: &str, rarity: i32) -> ArenaAugmentMetadata {
    ArenaAugmentMetadata {
        id,
        name: name.to_string(),
        desc: desc.to_string(),
        icon_url: format!("https://raw.communitydragon.org/latest/{id}.png"),
        rarity,
        ability_slot: None,
    }
}

fn sample_ddragon() -> DataDragonCache {
    DataDragonCache {
        version: "16.25.1".to_string(),
        arena_augments: HashMap::from([
            (1039, aug_meta(1039, "Frost Wraith", "Autocast Root nearby enemies.", 1)),
            (1048, aug_meta(1048, "Jeweled Gauntlet", "", 8)),
            (2024, aug_meta(2024, "Crit 'n Cast", "", 1)),
            (2055, aug_meta(2055, "Multishot", "", 8)),
            (2100, aug_meta(2100, "Pursuit of Haste", "", 4)),
            (2103, aug_meta(2103, "From Downtown", "", 4)),
            (2116, aug_meta(2116, "Pursuit of Power", "", 4)),
            (3176, aug_meta(3176, "", "", 4)),
        ]),
        ..Default::default()
    }
}

fn sample_meta_en_json() -> serde_json::Value {
    serde_json::json!({
        "data": [
            {
                "id": 1048,
                "name": "Jeweled Gauntlet",
                "desc": "Your Abilities can <crit>Critically Strike</crit>.<br><br>Gain <crit> ? Crit Chance</crit>."
            },
            {
                "id": 2055,
                "name": "Multishot",
                "desc": "<font color='#F0C200'>QUEST:</font> Hit enemy Champions with <font color='#F0C200'>?</font> ? times.<br><br><font color='#F0C200'>REWARD:</font> Fire additional missiles per Quest Level."
            },
            {
                "id": 2100,
                "name": "Pursuit of Haste",
                "desc": "<font color='#F0C200'>QUEST:</font> Hit enemy champions with <font color='#F0C200'>?</font> ? times.<br><br><font color='#F0C200'>REWARD:</font> Gain Ability Haste on <font color='#F0C200'>?</font> per Quest Level up to 160."
            },
            {
                "id": 2103,
                "name": "From Downtown",
                "desc": "<font color='#F0C200'>QUEST:</font> <keywordMajor>Snipe</keywordMajor> ? enemy champions with abilities<br><br><font color='#F0C200'>REWARD:</font> Send a meteor at <keywordMajor>Sniped</keywordMajor> enemy champions, dealing <magicDamage>Magic damage</magicDamage> in an area around them"
            },
            {
                "id": 2116,
                "name": "Pursuit of Power",
                "desc": "<font color='#F0C200'>QUEST:</font> Hit enemy champions with <font color='#F0C200'>?</font> ? times.<br><br><font color='#F0C200'>REWARD:</font> Permanently increase <font color='#F0C200'>?</font> damage."
            },
            {
                "id": 3176,
                "name": "Empower!",
                "desc": "<evolve>Empower</evolve> <font color='#F0C200'>?</font>!<br><br><evolve>Empowered</evolve> <font color='#F0C200'>?</font> gains <scaleAbilityHaste>20 Ability Haste</scaleAbilityHaste>."
            },
            {
                "id": 9999,
                "name": "Internal_Key_Only",
                "desc": ""
            }
        ]
    })
}

#[test]
fn test_parse_meta_catalog_and_hydrate_missing_or_stub_descriptions() {
    let meta = parse_mayhem_augment_meta_json(&sample_meta_en_json()).unwrap();
    assert!(!meta.contains_key(&9999));
    assert_eq!(meta[&2116].name, "Pursuit of Power");

    let payload = concat!(
        r#"[{"id":2116,"name":"Pursuit of Power","tier":1,"performance":83.31,"popular":0.95,"desc":"","tooltip":""},"#,
        r#"{"id":2100,"name":"Pursuit of Haste","tier":2,"performance":78.38,"popular":0.48,"desc":"","tooltip":""},"#,
        r#"{"id":2103,"name":"From Downtown","tier":1,"performance":85.0,"popular":1.2,"desc":"","tooltip":"<br><br><flavorText>Bang! Bang! Oh, what a shot!</flavorText>"},"#,
        r#"{"id":3176,"name":"Empower!","tier":0,"performance":86.7,"popular":1.89,"desc":"","tooltip":"<evolve>Empowered </evolve>"},"#,
        r#"{"id":1048,"name":"Jeweled Gauntlet","tier":0,"performance":92.1,"popular":2.4,"desc":"","tooltip":"Your Abilities can <crit>Critically Strike</crit> for 45% increased damage.<br><br>Gain <crit> ? Crit Chance</crit>."}]"#,
    );
    let html = format!(
        r#"<html><script>self.__next_f.push([1,{}])</script></html>"#,
        serde_json::to_string(&format!(r#"6c:["$","$L6d",null,{{"data":{payload}}}]"#)).unwrap()
    );

    let parsed = parse_aram_mayhem_augments_html_with_meta(
        &html,
        &sample_ddragon(),
        AppLocale::EnUs,
        Some(&meta),
    )
    .unwrap();
    let by_id: HashMap<i32, &AramAugmentEntry> = parsed.iter().map(|a| (a.id, a)).collect();

    assert_eq!(
        by_id[&2116].desc,
        "QUEST: Hit enemy champions with an Ability multiple times. REWARD: Permanently increase an Ability damage."
    );
    assert_eq!(
        by_id[&2100].desc,
        "QUEST: Hit enemy champions with an Ability multiple times. REWARD: Gain Ability Haste on an Ability per Quest Level up to 160."
    );
    assert!(by_id[&2103].desc.starts_with("QUEST: Snipe enemy champions with abilities"));
    assert_eq!(
        by_id[&3176].desc,
        "Empower an Ability! Empowered Ability gains 20 Ability Haste."
    );
    assert!(by_id[&1048].desc.contains("45% increased damage"));
}

#[test]
fn test_placeholder_sanitization_handles_pt_br_x_times_and_numeric_variants() {
    assert!(has_unresolved_augment_placeholder(
        "MISSÃO: atinja Campeões inimigos com uma habilidade ?x."
    ));
    assert_eq!(
        clean_augment_description_with_context(
            "<font color='#F0C200'>MISSÃO:</font> atinja Campeões inimigos com <font color='#F0C200'>?</font> ?x.<br><br><font color='#F0C200'>RECOMPENSA:</font> aumenta permanentemente o dano de <font color='#F0C200'>?</font>.",
            AppLocale::PtBr,
            None,
        ),
        "MISSÃO: atinja Campeões inimigos com uma habilidade várias vezes. RECOMPENSA: aumenta permanentemente o dano de uma habilidade."
    );
    assert_eq!(
        clean_augment_description_with_context(
            "você lança 1 + ? projéteis que causam <magicDamage>? de Dano Mágico</magicDamage> cada.",
            AppLocale::PtBr,
            None,
        ),
        "você lança projéteis adicionais que causam Dano Mágico cada."
    );
    assert_eq!(
        clean_augment_description_with_context(
            "Recebe <healing>?% de Resistência do Escudo e Cura</healing>. Teleporta-se e concede <shield>? de Escudo</shield>, e aumenta para ? do dano sofrido.",
            AppLocale::PtBr,
            None,
        ),
        "Recebe bônus de Resistência do Escudo e Cura. Teleporta-se e concede Escudo, e aumenta para uma parcela maior do dano sofrido."
    );
    assert_eq!(
        clean_augment_description_with_context(
            "Gain <healing>?% Heal and Shield Power</healing>. Ignore Pain is increased to ? of damage received.",
            AppLocale::EnUs,
            None,
        ),
        "Gain bonus Heal and Shield Power. Ignore Pain is increased for damage received."
    );
}

#[tokio::test]
async fn test_legacy_disk_cache_self_heals_missing_descs_and_prunes_ghost_cards_via_meta() {
    let dir = std::env::temp_dir().join(format!(
        "schumazgg_aram_meta_heal_{}",
        std::process::id()
    ));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();

    let dd = sample_ddragon();
    let legacy_cache = vec![
        AramAugmentEntry {
            id: 2116, name: "Pursuit of Power".to_string(), tier: 1, rarity: Some(4),
            performance: 83.31, popular: 0.95,
            icon_url: dd.arena_augments[&2116].icon_url.clone(),
            desc: String::new(),
        },
        AramAugmentEntry {
            id: 2100, name: "Pursuit of Haste".to_string(), tier: 2, rarity: Some(4),
            performance: 78.38, popular: 0.48,
            icon_url: dd.arena_augments[&2100].icon_url.clone(),
            desc: String::new(),
        },
        AramAugmentEntry {
            id: 3176, name: "Empower!".to_string(), tier: 0, rarity: Some(4),
            performance: 86.7, popular: 1.89,
            icon_url: dd.arena_augments[&3176].icon_url.clone(),
            desc: "Empowered".to_string(),
        },
        AramAugmentEntry {
            id: 2103, name: "From Downtown".to_string(), tier: 1, rarity: Some(4),
            performance: 85.0, popular: 1.2,
            icon_url: dd.arena_augments[&2103].icon_url.clone(),
            desc: "Bang! Bang! Oh, what a shot!".to_string(),
        },
        AramAugmentEntry {
            id: 2024, name: "Crit 'n Cast".to_string(), tier: 5, rarity: Some(1),
            performance: 170.0, popular: 0.0,
            icon_url: dd.arena_augments[&2024].icon_url.clone(),
            desc: String::new(),
        },
        AramAugmentEntry {
            id: 1039, name: "Frost Wraith".to_string(), tier: 5, rarity: Some(1),
            performance: 120.0, popular: 0.0,
            icon_url: dd.arena_augments[&1039].icon_url.clone(),
            desc: "Autocast Root nearby enemies.".to_string(),
        },
    ];
    let aug_path = aram_augments_file_path(&dir, AppLocale::EnUs, "xerath");
    crate::storage::write_lz4_envelope(&aug_path, "16.25", &legacy_cache).unwrap();

    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/meta/aram-augments"))
        .and(query_param("hl", "en_US"))
        .respond_with(ResponseTemplate::new(200).set_body_json(sample_meta_en_json()))
        .expect(1)
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .and(path("/en/xerath/augments"))
        .respond_with(ResponseTemplate::new(200))
        .expect(0)
        .mount(&server)
        .await;

    let (mcp_url, web_base, meta_base) = (
        format!("{}/mcp_unused", server.uri()),
        format!("{}/en", server.uri()),
        format!("{}/meta/aram-augments", server.uri()),
    );
    let query = AramAugmentsQuery {
        champion_key: "Xerath",
        mcp_endpoint: &mcp_url,
        web_base: &web_base,
        meta_base: Some(&meta_base),
        locale: AppLocale::EnUs,
        aram_dir: Some(&dir),
        known_latest: Some("16.25"),
        html_fallback_enabled: true,
    };

    build_provider_caches().aram_augments.clear_ram();
    build_provider_caches().aram_augment_meta.clear_ram();
    let client = reqwest::Client::new();
    let healed = fetch_aram_mayhem_augments_internal(&client, &query, &dd)
        .await
        .unwrap();

    assert_eq!(healed.len(), 4);
    assert!(!healed.iter().any(|a| a.id == 2024 || a.id == 1039));
    let by_id: HashMap<i32, &AramAugmentEntry> = healed.iter().map(|a| (a.id, a)).collect();
    assert!(!by_id[&2116].desc.is_empty());
    assert!(!by_id[&2100].desc.is_empty());
    assert!(by_id[&3176].desc.contains("20 Ability Haste"));
    assert!(by_id[&2103].desc.starts_with("QUEST:"));

    // Second call uses RAM (0 extra HTTP calls); disk .lz4 is also persisted healed.
    let cached = fetch_aram_mayhem_augments_internal(&client, &query, &dd)
        .await
        .unwrap();
    assert_eq!(cached.len(), 4);
    let disk_env = crate::storage::read_lz4_envelope::<Vec<AramAugmentEntry>>(&aug_path).unwrap();
    assert_eq!(disk_env.payload.len(), 4);
    assert!(aram_augment_meta_file_path(&dir, AppLocale::EnUs).exists());

    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn test_ram_first_skips_meta_and_rehydrate_until_ddragon_version_changes_and_shares_arc_meta() {
    let dir = std::env::temp_dir().join(format!("schumazgg_aram_ram_first_{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();

    let mut dd = sample_ddragon();
    let html = format!(
        r#"<html><script>self.__next_f.push([1,{}])</script></html>"#,
        serde_json::to_string(
            r#"6c:["$","$L6d",null,{"data":[{"id":3176,"name":"Empower!","tier":0,"performance":86.7,"popular":1.89,"desc":"","tooltip":"<evolve>Empowered </evolve>"}]}]"#
        )
        .unwrap()
    );
    let server = MockServer::start().await;
    Mock::given(method("GET")).and(path("/meta/aram-augments")).and(query_param("hl", "en_US"))
        .respond_with(ResponseTemplate::new(200).set_body_json(sample_meta_en_json())).expect(2).mount(&server).await;
    Mock::given(method("GET")).and(path("/en/xerath/augments"))
        .respond_with(ResponseTemplate::new(200).set_body_string(html)).expect(1).mount(&server).await;

    let (mcp_url, web_base, meta_base) = (
        format!("{}/mcp_unused", server.uri()),
        format!("{}/en", server.uri()),
        format!("{}/meta/aram-augments", server.uri()),
    );
    let meta_key = aram_augment_meta_cache_key(AppLocale::EnUs, &meta_base);
    let query = AramAugmentsQuery {
        champion_key: "Xerath", mcp_endpoint: &mcp_url, web_base: &web_base, meta_base: Some(&meta_base),
        locale: AppLocale::EnUs, aram_dir: Some(&dir), known_latest: Some("16.25"), html_fallback_enabled: true,
    };
    let client = reqwest::Client::new();

    // 1. Cold call fetches meta (HTTP #1) + HTML (HTTP #1); L1 meta RAM hits share the same Arc.
    let first = fetch_aram_mayhem_augments_internal(&client, &query, &dd).await.unwrap();
    assert_eq!((first.len(), first[0].name.as_str()), (1, "Empower!"));
    let meta_a = fetch_mayhem_augment_meta_best_effort(&client, Some(&meta_base), AppLocale::EnUs, Some(&dir), Some("16.25")).await.unwrap();
    let meta_b = fetch_mayhem_augment_meta_best_effort(&client, Some(&meta_base), AppLocale::EnUs, Some(&dir), Some("16.25")).await.unwrap();
    assert!(std::sync::Arc::ptr_eq(&meta_a, &meta_b));

    // 2. Evict meta RAM & disk and mutate dd under SAME version: hot RAM hit skips meta & rehydration.
    build_provider_caches().aram_augment_meta.remove_ram(&meta_key);
    let _ = std::fs::remove_file(aram_augment_meta_file_path(&dir, AppLocale::EnUs));
    dd.arena_augments.get_mut(&3176).unwrap().name = "Mutated Same Version".to_string();
    let hot = fetch_aram_mayhem_augments_internal(&client, &query, &dd).await.unwrap();
    assert_eq!(hot[0].name, "Empower!");
    assert!(build_provider_caches().aram_augment_meta.get_ram(&meta_key, None).is_none());

    // 3. Bump ddragon.version: forces rehydration + meta fetch (HTTP #2) with 0 extra HTML calls.
    dd.version = "16.26.1".to_string();
    dd.arena_augments.get_mut(&3176).unwrap().name = "Empower Rehydrated".to_string();
    let rehydrated = fetch_aram_mayhem_augments_internal(&client, &query, &dd).await.unwrap();
    assert_eq!(rehydrated[0].name, "Empower Rehydrated");
    assert!(build_provider_caches().aram_augment_meta.get_ram(&meta_key, None).is_some());

    let _ = std::fs::remove_dir_all(&dir);
}
