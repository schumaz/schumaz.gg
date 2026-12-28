use super::augments::{AramAugmentsQuery, fetch_aram_mayhem_augments_internal};
use super::cache::{
    ARAM_CACHE_TTL, ARAM_MAYHEM_CACHE_TTL, aram_augments_cache_key, aram_augments_file_path,
    aram_disk_ttl_secs, aram_ram_ttl, aram_tier_cache_key, aram_tier_file_path,
    is_aram_patch_compatible, is_valid_cached_augments, prewarm_aram_tier_lists_from_dir_at,
};
use super::{AramTierQuery, OPGG_ARAM_MAYHEM_WEB_URL, OPGG_ARAM_REST_URL, fetch_aram_tier_list_internal};
use crate::build_provider::cache::{CachedAramAugments, build_provider_caches};
use crate::build_provider::models::DataDragonCache;
use crate::models::{
    AppLocale, AramAugmentEntry, AramChampionRank, AramMode, ArenaAugmentMetadata, ChampionMetadata,
};
use std::collections::HashMap;
use std::time::{Duration, Instant};
use wiremock::matchers::{method, path};
use wiremock::{Mock, MockServer, ResponseTemplate};

fn make_cache_test_dd() -> DataDragonCache {
    DataDragonCache {
        version: "16.25.1".to_string(),
        champions: HashMap::from([(
            4,
            ChampionMetadata {
                champion_id: 4,
                key_name: "TwistedFate".to_string(),
                display_name: "Twisted Fate".to_string(),
                icon_url: "https://ddragon.leagueoflegends.com/cdn/16.25.1/img/champion/TwistedFate.png".to_string(),
            },
        )]),
        arena_augments: HashMap::from([
            (1074, ArenaAugmentMetadata {
                id: 1074, name: "Raio Encolhedor".to_string(), desc: "Reduz dano.".to_string(),
                icon_url: "https://raw.communitydragon.org/latest/shrinkray.png".to_string(),
                rarity: 4, ability_slot: None,
            }),
            (3075, ArenaAugmentMetadata {
                id: 3075, name: "Coice".to_string(), desc: "Dano extra.".to_string(),
                icon_url: "https://raw.communitydragon.org/latest/recoil.png".to_string(),
                rarity: 4, ability_slot: None,
            }),
        ]),
        ..Default::default()
    }
}

fn sample_rank() -> Vec<AramChampionRank> {
    vec![AramChampionRank {
        id: 4,
        key: "twistedfate".to_string(),
        name: "Twisted Fate".to_string(),
        icon_url: "https://ddragon.leagueoflegends.com/cdn/16.25.1/img/champion/TwistedFate.png"
            .to_string(),
        tier: 0,
        rank: 1,
        win_rate: Some(54.2),
        pick_rate: Some(6.1),
    }]
}

#[test]
fn test_aram_mode_ttl_constants_and_patch_compatibility() {
    assert_eq!(aram_ram_ttl(AramMode::Aram), Duration::from_secs(15 * 60));
    assert_eq!(aram_ram_ttl(AramMode::Aram), ARAM_CACHE_TTL);
    assert_eq!(
        aram_ram_ttl(AramMode::AramMayhem),
        Duration::from_secs(60 * 60)
    );
    assert_eq!(aram_ram_ttl(AramMode::AramMayhem), ARAM_MAYHEM_CACHE_TTL);

    assert_eq!(aram_disk_ttl_secs(AramMode::Aram), 48 * 3600);
    assert_eq!(aram_disk_ttl_secs(AramMode::AramMayhem), 72 * 3600);

    assert!(is_aram_patch_compatible("16.25", Some("16.25")));
    assert!(!is_aram_patch_compatible("16.24", Some("16.25")));
    assert!(!is_aram_patch_compatible("", Some("16.25")));
    assert!(is_aram_patch_compatible("", None));
    assert!(is_aram_patch_compatible("16.24", None));
}

#[test]
fn test_prewarm_aram_respects_72h_mayhem_ttl_48h_classic_ttl_and_patch_invalidation() {
    let dir = std::env::temp_dir().join(format!("schumazgg_aram_prewarm_{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();

    let dd = make_cache_test_dd();
    let now = 2_000_000_000u64;
    let age_60h = now - 60 * 3600; // > 48h (expired for Classic), < 72h (fresh for Mayhem)

    let classic_path = aram_tier_file_path(&dir, AramMode::Aram, AppLocale::PtBr);
    let mayhem_path = aram_tier_file_path(&dir, AramMode::AramMayhem, AppLocale::PtBr);
    crate::storage::write_lz4_envelope_at(&classic_path, "16.25", &sample_rank(), age_60h).unwrap();
    crate::storage::write_lz4_envelope_at(&mayhem_path, "16.25", &sample_rank(), age_60h).unwrap();

    let classic_key = aram_tier_cache_key(AramMode::Aram, AppLocale::PtBr, OPGG_ARAM_REST_URL, OPGG_ARAM_MAYHEM_WEB_URL);
    let mayhem_key = aram_tier_cache_key(AramMode::AramMayhem, AppLocale::PtBr, OPGG_ARAM_REST_URL, OPGG_ARAM_MAYHEM_WEB_URL);
    build_provider_caches().aram_tiers.remove_ram(&classic_key);
    build_provider_caches().aram_tiers.remove_ram(&mayhem_key);

    // Same patch (16.25) at 60h age -> only Mayhem is prewarmed (1 of 2); 16.26 invalidates both (0 of 2)
    assert_eq!(prewarm_aram_tier_lists_from_dir_at(&dir, AppLocale::PtBr, &dd, now, Some("16.25")), 1);
    assert_eq!(prewarm_aram_tier_lists_from_dir_at(&dir, AppLocale::PtBr, &dd, now, Some("16.26")), 0);
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn test_mayhem_tier_and_augments_72h_disk_hit_and_patch_invalidation() {
    let dir = std::env::temp_dir().join(format!("schumazgg_mayhem_ttl_patch_{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();

    let dd = make_cache_test_dd();
    let client = reqwest::Client::new();
    let age_60h = crate::storage::now_unix_secs().saturating_sub(60 * 3600);

    // 1. Mayhem tier list aged 60h on disk (same patch 16.25) -> 0 network calls; 16.26 triggers REST (.expect(1))
    let mayhem_path = aram_tier_file_path(&dir, AramMode::AramMayhem, AppLocale::PtBr);
    crate::storage::write_lz4_envelope_at(&mayhem_path, "16.25", &sample_rank(), age_60h).unwrap();

    let mock_server = MockServer::start().await;
    let rest_tier = serde_json::json!({
        "data": [{ "id": 4, "average_stats": { "win_rate": 0.542, "pick_rate": 0.061, "tier": 0, "rank": 1 } }]
    });
    Mock::given(method("GET")).and(path("/mayhem_ttl_rest"))
        .respond_with(ResponseTemplate::new(200).set_body_json(rest_tier)).expect(1).mount(&mock_server).await;

    let (rest_url, unused_html_url) = (format!("{}/mayhem_ttl_rest", mock_server.uri()), format!("{}/unused_mayhem_html", mock_server.uri()));
    let q_tier_16_25 = AramTierQuery {
        mode: AramMode::AramMayhem, aram_rest_url: &rest_url, mayhem_web_url: &unused_html_url,
        locale: AppLocale::PtBr, aram_dir: Some(&dir), known_latest: Some("16.25"), html_fallback_enabled: true,
    };
    let q_tier_16_26 = AramTierQuery { known_latest: Some("16.26"), ..q_tier_16_25 };
    assert_eq!(fetch_aram_tier_list_internal(&client, &q_tier_16_25, &dd).await.unwrap()[0].id, 4);
    assert_eq!(fetch_aram_tier_list_internal(&client, &q_tier_16_26, &dd).await.unwrap()[0].id, 4);

    // 2. Mayhem augments aged 60h on disk (same patch 16.25) -> disk hit (0 network calls);
    //    patch bump to 16.26 invalidates RAM + disk and fetches from primary HTML RSC (.expect(1)).
    let aug_path = aram_augments_file_path(&dir, AppLocale::PtBr, "twistedfate");
    let cached_augs = vec![AramAugmentEntry {
        id: 3075, name: "Coice".to_string(), tier: 0, rarity: Some(4), performance: 99.6, popular: 3.8,
        icon_url: "https://raw.communitydragon.org/latest/recoil.png".to_string(), desc: "Dano extra.".to_string(),
    }];
    crate::storage::write_lz4_envelope_at(&aug_path, "16.25", &cached_augs, age_60h).unwrap();

    let html_aug = format!(
        r#"<html><script>self.__next_f.push([1,{}])</script></html>"#,
        serde_json::to_string(r#"6c:["$","$L6d",null,{"data":[{"id":3075,"name":"Coice","tier":0,"performance":99.6,"popular":3.8,"desc":"Dano extra."}]}]"#).unwrap()
    );
    Mock::given(method("GET")).and(path("/mayhem_ttl_aug/twistedfate/augments"))
        .respond_with(ResponseTemplate::new(200).set_body_string(html_aug)).expect(1).mount(&mock_server).await;
    Mock::given(method("POST")).and(path("/mayhem_ttl_mcp"))
        .respond_with(ResponseTemplate::new(200)).expect(0).mount(&mock_server).await;

    let (mcp_url, aug_base) = (format!("{}/mayhem_ttl_mcp", mock_server.uri()), format!("{}/mayhem_ttl_aug", mock_server.uri()));
    let q_aug_16_25 = AramAugmentsQuery {
        champion_key: "Twisted Fate", mcp_endpoint: &mcp_url, web_base: &aug_base, meta_base: None,
        locale: AppLocale::PtBr, aram_dir: Some(&dir), known_latest: Some("16.25"), html_fallback_enabled: true,
    };
    let q_aug_16_26 = AramAugmentsQuery { known_latest: Some("16.26"), ..q_aug_16_25 };
    assert_eq!(fetch_aram_mayhem_augments_internal(&client, &q_aug_16_25, &dd).await.unwrap()[0].id, 3075);

    // Verify 40-minute-old RAM entry is still valid within 60-min Mayhem RAM TTL; 16.26 hits HTML RSC once.
    let ram_key = aram_augments_cache_key(AppLocale::PtBr, &mcp_url, &aug_base, "twistedfate");
    build_provider_caches().aram_augments.insert_ram_at(
        ram_key, Instant::now() - Duration::from_secs(40 * 60), "16.25",
        CachedAramAugments::unhydrated(cached_augs),
    );
    assert_eq!(fetch_aram_mayhem_augments_internal(&client, &q_aug_16_25, &dd).await.unwrap()[0].id, 3075);
    assert_eq!(fetch_aram_mayhem_augments_internal(&client, &q_aug_16_26, &dd).await.unwrap()[0].id, 3075);

    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn test_revalidates_legacy_lz4_containing_only_tier_ge_3() {
    let dir = std::env::temp_dir().join(format!("schumazgg_legacy_tier3_{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();

    let dd = make_cache_test_dd();
    let client = reqwest::Client::new();
    let now = crate::storage::now_unix_secs();
    let legacy_augs = vec![AramAugmentEntry {
        id: 1074, name: "Raio Encolhedor".to_string(), tier: 3, rarity: Some(4),
        performance: 79.75, popular: 0.22,
        icon_url: "https://raw.communitydragon.org/latest/shrinkray.png".to_string(),
        desc: "Reduz dano.".to_string(),
    }];
    assert!(!is_valid_cached_augments(&legacy_augs, true));
    assert!(is_valid_cached_augments(&legacy_augs, false));

    let aug_path = aram_augments_file_path(&dir, AppLocale::PtBr, "twistedfate");
    crate::storage::write_lz4_envelope_at(&aug_path, "16.25", &legacy_augs, now).unwrap();

    let server = MockServer::start().await;
    let html_aug = format!(
        r#"<html><script>self.__next_f.push([1,{}])</script></html>"#,
        serde_json::to_string(
            r#"6c:["$","$L6d",null,{"data":[{"id":3075,"name":"Coice","tier":0,"performance":99.6,"popular":3.8,"desc":"Dano extra."},{"id":1074,"name":"Raio Encolhedor","tier":3,"performance":79.75,"popular":0.22,"desc":"Reduz dano."}]}]"#
        ).unwrap()
    );
    Mock::given(method("GET")).and(path("/legacy_reval/twistedfate/augments"))
        .respond_with(ResponseTemplate::new(200).set_body_string(html_aug)).expect(1).mount(&server).await;
    Mock::given(method("POST")).and(path("/legacy_reval_mcp"))
        .respond_with(ResponseTemplate::new(200)).expect(0).mount(&server).await;

    let (mcp_url, web_base) = (format!("{}/legacy_reval_mcp", server.uri()), format!("{}/legacy_reval", server.uri()));
    let ram_key = aram_augments_cache_key(AppLocale::PtBr, &mcp_url, &web_base, "twistedfate");
    build_provider_caches().aram_augments.insert_ram(
        ram_key, "16.25", CachedAramAugments::unhydrated(legacy_augs),
    );

    let query = AramAugmentsQuery {
        champion_key: "Twisted Fate", mcp_endpoint: &mcp_url, web_base: &web_base, meta_base: None,
        locale: AppLocale::PtBr, aram_dir: Some(&dir), known_latest: Some("16.25"),
        html_fallback_enabled: true,
    };
    let refreshed = fetch_aram_mayhem_augments_internal(&client, &query, &dd).await.unwrap();
    assert_eq!(refreshed.iter().map(|a| (a.id, a.tier)).collect::<Vec<_>>(), vec![(3075, 0), (1074, 3)]);

    // Subsequent call hits the revalidated cache with 0 extra network calls, and disk .lz4 now has tier < 3.
    let cached = fetch_aram_mayhem_augments_internal(&client, &query, &dd).await.unwrap();
    assert_eq!(cached.len(), 2);
    let disk_env = crate::storage::read_lz4_envelope::<Vec<AramAugmentEntry>>(&aug_path).unwrap();
    assert!(disk_env.payload.iter().any(|a| a.tier < 3));
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn test_shared_rest_cache_between_classic_and_mayhem_and_html_isolation() {
    let dir = std::env::temp_dir().join(format!("schumazgg_aram_shared_{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();

    let dd = make_cache_test_dd();
    let client = reqwest::Client::new();
    let server = MockServer::start().await;
    let rest_body = serde_json::json!({
        "data": [{ "id": 4, "average_stats": { "win_rate": 0.542, "pick_rate": 0.061, "tier": 1, "rank": 1 } }]
    });

    // 1. Classic fetches REST once -> Mayhem hits shared RAM, then shared disk after RAM trim.
    Mock::given(method("GET")).and(path("/shared_rest_1"))
        .respond_with(ResponseTemplate::new(200).set_body_json(rest_body.clone()))
        .expect(1).mount(&server).await;
    let rest_1 = format!("{}/shared_rest_1", server.uri());
    let unused_html = format!("{}/unused_html", server.uri());
    let q_classic = AramTierQuery {
        mode: AramMode::Aram, aram_rest_url: &rest_1, mayhem_web_url: &unused_html,
        locale: AppLocale::PtBr, aram_dir: Some(&dir), known_latest: Some("16.25"),
        html_fallback_enabled: true,
    };
    let q_mayhem = AramTierQuery { mode: AramMode::AramMayhem, ..q_classic };

    let c1 = fetch_aram_tier_list_internal(&client, &q_classic, &dd).await.unwrap();
    let m1 = fetch_aram_tier_list_internal(&client, &q_mayhem, &dd).await.unwrap();
    build_provider_caches().aram_tiers.remove_ram(&aram_tier_cache_key(AramMode::Aram, AppLocale::PtBr, &rest_1, &unused_html));
    let m2 = fetch_aram_tier_list_internal(&client, &q_mayhem, &dd).await.unwrap();
    assert_eq!((c1[0].id, m1[0].id, m2[0].id), (4, 4, 4));
    assert!(aram_tier_file_path(&dir, AramMode::Aram, AppLocale::PtBr).exists());
    assert!(!aram_tier_file_path(&dir, AramMode::AramMayhem, AppLocale::PtBr).exists());

    // 2. 60h-old shared disk file hits for Mayhem (72h TTL) without polluting Classic (48h TTL).
    let age_60h = crate::storage::now_unix_secs().saturating_sub(60 * 3600);
    let shared_path = aram_tier_file_path(&dir, AramMode::Aram, AppLocale::PtBr);
    crate::storage::write_lz4_envelope_at(&shared_path, "16.25", &sample_rank(), age_60h).unwrap();
    Mock::given(method("GET")).and(path("/shared_rest_60h"))
        .respond_with(ResponseTemplate::new(200).set_body_json(rest_body))
        .expect(1).mount(&server).await;
    let rest_60h = format!("{}/shared_rest_60h", server.uri());
    let q_60h_mayhem = AramTierQuery { aram_rest_url: &rest_60h, ..q_mayhem };
    let q_60h_classic = AramTierQuery { mode: AramMode::Aram, ..q_60h_mayhem };
    assert_eq!(fetch_aram_tier_list_internal(&client, &q_60h_mayhem, &dd).await.unwrap()[0].id, 4);
    assert_eq!(fetch_aram_tier_list_internal(&client, &q_60h_classic, &dd).await.unwrap()[0].id, 4);

    // 3. Mayhem HTML fallback does NOT pollute Classic's shared REST cache.
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let html_tier = format!(
        r#"<html><script>self.__next_f.push([1,{}])</script></html>"#,
        serde_json::to_string(r#"1a:["$","$L32",null,{"champions":[{"key":"twisted_fate","name":"Twisted Fate","id":4,"tier":1,"rank":1}]}]"#).unwrap()
    );
    Mock::given(method("GET")).and(path("/shared_rest_down")).respond_with(ResponseTemplate::new(503)).expect(1).mount(&server).await;
    Mock::given(method("GET")).and(path("/shared_html_fb")).respond_with(ResponseTemplate::new(200).set_body_string(html_tier)).expect(1).mount(&server).await;
    let (rest_down, html_fb) = (format!("{}/shared_rest_down", server.uri()), format!("{}/shared_html_fb", server.uri()));
    let q_fb_mayhem = AramTierQuery { aram_rest_url: &rest_down, mayhem_web_url: &html_fb, ..q_mayhem };
    let q_fb_classic = AramTierQuery { mode: AramMode::Aram, ..q_fb_mayhem };
    let fb = fetch_aram_tier_list_internal(&client, &q_fb_mayhem, &dd).await.unwrap();
    assert_eq!((fb[0].id, fb[0].win_rate), (4, None));
    assert!(fetch_aram_tier_list_internal(&client, &q_fb_classic, &dd).await.is_err());

    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn test_empty_patch_lz4_invalidated_when_known_latest_exists() {
    let dir = std::env::temp_dir().join(format!("schumazgg_aram_empty_patch_{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let (dd, client, now) = (make_cache_test_dd(), reqwest::Client::new(), crate::storage::now_unix_secs());

    // 1. Fresh `.lz4` with `patch == ""` is accepted only when `known_latest` is `None`.
    let classic_path = aram_tier_file_path(&dir, AramMode::Aram, AppLocale::PtBr);
    crate::storage::write_lz4_envelope_at(&classic_path, "", &sample_rank(), now).unwrap();
    assert_eq!(prewarm_aram_tier_lists_from_dir_at(&dir, AppLocale::PtBr, &dd, now, Some("16.25")), 0);
    assert_eq!(prewarm_aram_tier_lists_from_dir_at(&dir, AppLocale::PtBr, &dd, now, None), 1);

    // 2. Once `known_latest` exists, both tier list and augments `.lz4` with `patch == ""` refresh from network.
    let server = MockServer::start().await;
    let rest_body = serde_json::json!({ "data": [{ "id": 4, "average_stats": { "win_rate": 0.55, "pick_rate": 0.07, "tier": 0, "rank": 1 } }] });
    Mock::given(method("GET")).and(path("/empty_patch_rest"))
        .respond_with(ResponseTemplate::new(200).set_body_json(rest_body)).expect(1).mount(&server).await;
    let live_rest = format!("{}/empty_patch_rest", server.uri());
    let unused_html = format!("{}/empty_patch_unused_html", server.uri());
    let q_tier = AramTierQuery {
        mode: AramMode::Aram, aram_rest_url: &live_rest, mayhem_web_url: &unused_html,
        locale: AppLocale::PtBr, aram_dir: Some(&dir), known_latest: Some("16.25"), html_fallback_enabled: true,
    };
    assert_eq!(fetch_aram_tier_list_internal(&client, &q_tier, &dd).await.unwrap()[0].id, 4);
    assert_eq!(crate::storage::read_lz4_envelope::<Vec<AramChampionRank>>(&classic_path).unwrap().patch, "16.25");

    let aug_path = aram_augments_file_path(&dir, AppLocale::PtBr, "twistedfate");
    let unversioned_augs = vec![AramAugmentEntry {
        id: 3075, name: "Coice".to_string(), tier: 0, rarity: Some(4), performance: 90.0, popular: 2.0,
        icon_url: "https://raw.communitydragon.org/latest/recoil.png".to_string(), desc: "Dano antigo.".to_string(),
    }];
    crate::storage::write_lz4_envelope_at(&aug_path, "", &unversioned_augs, now).unwrap();

    let html_aug = format!(
        r#"<html><script>self.__next_f.push([1,{}])</script></html>"#,
        serde_json::to_string(r#"6c:["$","$L6d",null,{"data":[{"id":3075,"name":"Coice","tier":0,"performance":99.6,"popular":3.8,"desc":"Dano novo."}]}]"#).unwrap()
    );
    Mock::given(method("GET")).and(path("/empty_patch_aug/twistedfate/augments"))
        .respond_with(ResponseTemplate::new(200).set_body_string(html_aug)).expect(1).mount(&server).await;
    let (mcp_url, web_base) = (format!("{}/empty_patch_mcp", server.uri()), format!("{}/empty_patch_aug", server.uri()));
    let q_aug = AramAugmentsQuery {
        champion_key: "Twisted Fate", mcp_endpoint: &mcp_url, web_base: &web_base, meta_base: None,
        locale: AppLocale::PtBr, aram_dir: Some(&dir), known_latest: Some("16.25"), html_fallback_enabled: true,
    };
    assert_eq!(fetch_aram_mayhem_augments_internal(&client, &q_aug, &dd).await.unwrap()[0].desc, "Dano novo.");
    assert_eq!(crate::storage::read_lz4_envelope::<Vec<AramAugmentEntry>>(&aug_path).unwrap().patch, "16.25");
    let _ = std::fs::remove_dir_all(&dir);
}
