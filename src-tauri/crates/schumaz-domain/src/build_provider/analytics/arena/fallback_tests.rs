use super::cache::{ARENA_VERSIONS_CACHE_TTL, peek_latest_cached_arena_version_in};
use super::{
    ArenaTierQuery, arena_versions_file_path, fetch_arena_tier_list_with_query,
    fetch_arena_versions_in,
};
use crate::build_provider::cache::{STALE_FALLBACK_RAM_TTL, build_provider_caches};
use crate::build_provider::models::{ChampionMetadata, DataDragonCache};
use crate::models::AppLocale;
use crate::storage::TieredCache;
use serde_json::json;
use std::collections::HashMap;
use std::time::Duration;
use wiremock::matchers::{method, path, query_param};
use wiremock::{Mock, MockServer, ResponseTemplate};

fn make_arena_dd() -> DataDragonCache {
    let mut champions = HashMap::new();
    champions.insert(
        350,
        ChampionMetadata {
            champion_id: 350,
            key_name: "Yuumi".to_string(),
            display_name: "Yuumi".to_string(),
            icon_url: "https://ddragon.leagueoflegends.com/cdn/16.22.1/img/champion/Yuumi.png"
                .to_string(),
        },
    );
    DataDragonCache {
        version: "16.22.1".to_string(),
        champions,
        ..Default::default()
    }
}

fn mature_arena_tier_json(version: &str) -> serde_json::Value {
    json!({
        "meta": { "version": version },
        "data": [{
            "id": 350,
            "is_rip": false,
            "average_stats": {
                "win": 5200, "play": 10000, "total_place": 33000, "first_place": 1500,
                "pick_rate": 0.07, "ban_rate": 0.14, "tier": 1, "rank": 1,
                "tier_data": { "tier": 1, "rank": 1 }
            }
        }]
    })
}

#[tokio::test]
async fn test_arena_tier_fallback_without_window_timestamp_expires_after_1h() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/arena_fb_ttl/global/champions/arena/versions"))
        .respond_with(
            ResponseTemplate::new(200).set_body_json(json!({ "data": ["16.22", "16.21"] })),
        )
        .mount(&server)
        .await;
    // Initial probe on 16.22 has < 30 matches -> triggers fallback; 2nd probe after 1h has mature sample
    Mock::given(method("GET"))
        .and(path("/arena_fb_ttl/global/champions/arena"))
        .and(query_param("version", "16.22"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "meta": { "version": "16.22", "match_count": 10 },
            "data": [{ "id": 350, "average_stats": { "win": 5, "play": 10, "tier_data": { "tier": 2, "rank": 5 } } }]
        })))
        .up_to_n_times(1)
        .expect(1)
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .and(path("/arena_fb_ttl/global/champions/arena"))
        .and(query_param("version", "16.22"))
        .respond_with(ResponseTemplate::new(200).set_body_json(mature_arena_tier_json("16.22")))
        .expect(1)
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .and(path("/arena_fb_ttl/global/champions/arena"))
        .and(query_param("version", "16.21"))
        .respond_with(ResponseTemplate::new(200).set_body_json(mature_arena_tier_json("16.21")))
        .expect(1)
        .mount(&server)
        .await;

    let tmp_dir = std::env::temp_dir().join(format!("schumaz_arena_fb_ttl_{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&tmp_dir);
    std::fs::create_dir_all(&tmp_dir).unwrap();

    let client = reqwest::Client::new();
    let dd = make_arena_dd();
    let now = crate::storage::now_unix_secs();
    let base = format!("{}/arena_fb_ttl", server.uri());
    let query_at = |now_unix| ArenaTierQuery {
        rest_base: &base,
        patch: None,
        patch_48h_protection: true,
        now_unix,
        locale: AppLocale::EnUs,
        arena_dir: Some(tmp_dir.as_path()),
    };

    let first = fetch_arena_tier_list_with_query(&client, &query_at(now), &dd)
        .await
        .unwrap();
    assert_eq!(first.active_patch, "16.21");
    assert!(first.patch_fallback_applied);

    // 1s before 1h unknown-window fallback cap -> disk hit (0 network calls)
    build_provider_caches().arena_tiers.clear_ram();
    let still_cached = fetch_arena_tier_list_with_query(
        &client,
        &query_at(now + crate::storage::FALLBACK_UNKNOWN_WINDOW_TTL_SECS - 1),
        &dd,
    )
    .await
    .unwrap();
    assert_eq!(still_cached.active_patch, "16.21");
    assert!(still_cached.patch_fallback_applied);

    // At exact 1h cap -> expires and refreshes onto mature 16.22
    build_provider_caches().arena_tiers.clear_ram();
    let refreshed = fetch_arena_tier_list_with_query(
        &client,
        &query_at(now + crate::storage::FALLBACK_UNKNOWN_WINDOW_TTL_SECS),
        &dd,
    )
    .await
    .unwrap();
    assert_eq!(refreshed.active_patch, "16.22");
    assert!(!refreshed.patch_fallback_applied);

    let _ = std::fs::remove_dir_all(&tmp_dir);
}

#[tokio::test]
async fn test_peek_latest_cached_arena_version_and_stale_while_error_ttl() {
    let tmp_dir = std::env::temp_dir().join(format!(
        "schumaz_arena_peek_ttl_{}",
        std::process::id()
    ));
    let _ = std::fs::remove_dir_all(&tmp_dir);
    std::fs::create_dir_all(&tmp_dir).unwrap();

    let cache = TieredCache::new();
    let rest_base = "https://arena-peek-ttl.invalid/api";
    let ver_file = arena_versions_file_path(&tmp_dir);
    let now = crate::storage::now_unix_secs();

    cache.insert_ram(rest_base.to_string(), "16.22", vec!["16.22".to_string()]);
    crate::storage::write_lz4_envelope_at(
        &ver_file,
        "16.23",
        &vec!["16.23".to_string(), "16.22".to_string()],
        now.saturating_sub(60),
    )
    .unwrap();

    // 1. Fresh RAM entry takes precedence; expired RAM falls through to fresh disk; expired disk returns None.
    assert_eq!(
        peek_latest_cached_arena_version_in(&cache, rest_base, Some(&tmp_dir), ARENA_VERSIONS_CACHE_TTL, now),
        Some("16.22".to_string())
    );
    assert_eq!(
        peek_latest_cached_arena_version_in(&cache, rest_base, Some(&tmp_dir), Duration::ZERO, now),
        Some("16.23".to_string())
    );
    assert_eq!(
        peek_latest_cached_arena_version_in(
            &cache,
            rest_base,
            Some(&tmp_dir),
            Duration::ZERO,
            now + crate::storage::VERSIONS_DISK_TTL_SECS,
        ),
        None
    );

    // 2. Stale-while-error fallback from expired disk caps RAM TTL to ~45s instead of 10 min.
    crate::storage::write_lz4_envelope_at(
        &ver_file,
        "16.22",
        &vec!["16.22".to_string(), "16.21".to_string()],
        1,
    )
    .unwrap();
    let offline = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/arena_swe/global/champions/arena/versions"))
        .respond_with(ResponseTemplate::new(503))
        .mount(&offline)
        .await;

    let client = reqwest::Client::new();
    let offline_base = format!("{}/arena_swe", offline.uri());
    let rescued = fetch_arena_versions_in(&cache, &client, &offline_base, Some(&tmp_dir)).await;
    assert_eq!(rescued, vec!["16.22", "16.21"]);

    let ram_entry = cache
        .get_ram(&offline_base, Some(ARENA_VERSIONS_CACHE_TTL))
        .expect("stale arena versions inserted into RAM");
    assert_eq!(ram_entry.max_ttl, Some(STALE_FALLBACK_RAM_TTL));

    let _ = std::fs::remove_dir_all(&tmp_dir);
}

#[test]
fn test_peek_latest_cached_arena_version_promotes_disk_hit_with_remaining_ttl() {
    let tmp_dir = std::env::temp_dir().join(format!(
        "schumaz_arena_peek_promote_{}",
        std::process::id()
    ));
    let _ = std::fs::remove_dir_all(&tmp_dir);
    std::fs::create_dir_all(&tmp_dir).unwrap();

    let cache = TieredCache::new();
    let rest_base = "https://arena-peek-promote.invalid/api";
    let cache_key = rest_base.to_string();
    let ver_file = arena_versions_file_path(&tmp_dir);
    let now = crate::storage::now_unix_secs();

    // 1. Fresh disk hit with 90s remaining (< 600s RAM TTL) promotes into RAM capped to 90s.
    crate::storage::write_lz4_envelope_at(
        &ver_file,
        "16.24",
        &vec!["16.24".to_string(), "16.23".to_string()],
        now.saturating_sub(crate::storage::VERSIONS_DISK_TTL_SECS - 90),
    )
    .unwrap();

    assert_eq!(
        peek_latest_cached_arena_version_in(
            &cache,
            rest_base,
            Some(&tmp_dir),
            ARENA_VERSIONS_CACHE_TTL,
            now,
        ),
        Some("16.24".to_string())
    );
    let promoted = cache
        .get_ram(&cache_key, Some(ARENA_VERSIONS_CACHE_TTL))
        .expect("fresh arena disk hit promoted to RAM");
    assert_eq!(promoted.payload, vec!["16.24", "16.23"]);
    assert_eq!(promoted.max_ttl, Some(Duration::from_secs(90)));

    // Subsequent peek serves from RAM even after disk file removal, and expires at +90s.
    std::fs::remove_file(&ver_file).unwrap();
    assert_eq!(
        peek_latest_cached_arena_version_in(
            &cache,
            rest_base,
            Some(&tmp_dir),
            ARENA_VERSIONS_CACHE_TTL,
            now,
        ),
        Some("16.24".to_string())
    );
    assert!(
        cache
            .get_ram_at(
                &cache_key,
                Some(ARENA_VERSIONS_CACHE_TTL),
                promoted.cached_at + Duration::from_secs(90),
            )
            .is_none()
    );

    // 2. Fresh disk hit with > ram_ttl remaining (2h) caps promoted max_ttl to ARENA_VERSIONS_CACHE_TTL.
    cache.clear_ram();
    crate::storage::write_lz4_envelope_at(
        &ver_file,
        "16.25",
        &vec!["16.25".to_string()],
        now.saturating_sub(3600),
    )
    .unwrap();
    assert_eq!(
        peek_latest_cached_arena_version_in(
            &cache,
            rest_base,
            Some(&tmp_dir),
            ARENA_VERSIONS_CACHE_TTL,
            now,
        ),
        Some("16.25".to_string())
    );
    let capped = cache
        .get_ram(&cache_key, Some(ARENA_VERSIONS_CACHE_TTL))
        .expect("fresh 2h arena disk hit promoted to RAM");
    assert_eq!(capped.max_ttl, Some(ARENA_VERSIONS_CACHE_TTL));

    let _ = std::fs::remove_dir_all(&tmp_dir);
}
