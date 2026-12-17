use super::*;
use wiremock::matchers::{method, path};
use wiremock::{Mock, MockServer, ResponseTemplate};

#[test]
fn test_derive_patch_major_minor_and_emergency_fallback() {
    assert_eq!(
        derive_patch_major_minor("16.24.1"),
        Some("16.24".to_string())
    );
    assert_eq!(derive_patch_major_minor("16.24"), Some("16.24".to_string()));
    assert_eq!(
        derive_patch_major_minor(" 25.1.2 "),
        Some("25.1".to_string())
    );
    assert_eq!(derive_patch_major_minor(""), None);
    assert_eq!(derive_patch_major_minor("16"), None);
    assert_eq!(derive_patch_major_minor("invalid.version"), None);

    assert_eq!(
        emergency_versions_from_ddragon(Some("16.24.1")),
        vec!["16.24".to_string()]
    );
    assert!(emergency_versions_from_ddragon(None).is_empty());
    assert!(emergency_versions_from_ddragon(Some("")).is_empty());
}

#[tokio::test]
async fn test_fetch_opgg_versions_disk_cache_and_stale_while_error() {
    let dir = std::env::temp_dir().join(format!("schumazgg_versions_cache_{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();

    let mock_server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/versions_disk_ok/global/champions/ranked/versions"))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
            "data": ["16.25", "16.24"]
        })))
        .expect(1)
        .mount(&mock_server)
        .await;

    let client = reqwest::Client::new();
    let ok_base = format!("{}/versions_disk_ok", mock_server.uri());
    let v1 = fetch_opgg_versions_with_cache_dir(&client, &ok_base, "global", Some(&dir)).await;
    assert_eq!(v1, vec!["16.25", "16.24"]);
    let disk_file = opgg_versions_file_path(&dir, "global");
    assert!(disk_file.exists());

    // Write an expired disk envelope and use a distinct base URL (not in RAM cache) to verify
    // stale-while-error offline fallback from disk.
    crate::storage::write_lz4_envelope_at(
        &disk_file,
        "16.25",
        &vec!["16.25".to_string(), "16.24".to_string()],
        1, // very old timestamp -> expired TTL
    )
    .unwrap();

    let offline_server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path(
            "/versions_disk_offline/global/champions/ranked/versions",
        ))
        .respond_with(ResponseTemplate::new(503))
        .mount(&offline_server)
        .await;

    let offline_base = format!("{}/versions_disk_offline", offline_server.uri());
    let local_cache = TieredCache::new();
    let stale_fallback = fetch_opgg_versions_internal(
        &local_cache,
        &client,
        &offline_base,
        "global",
        Some(&dir),
        None,
    )
    .await;
    assert_eq!(stale_fallback, vec!["16.25", "16.24"]);

    // Stale-while-error fallback must cap RAM retention to ~45s instead of the full 10-min TTL.
    let offline_key = format!("{}:global", offline_base);
    let ram_entry = local_cache
        .get_ram(&offline_key, Some(VERSIONS_CACHE_TTL))
        .expect("stale fallback inserted into RAM");
    assert_eq!(ram_entry.max_ttl, Some(STALE_FALLBACK_RAM_TTL));
    assert_eq!(STALE_FALLBACK_RAM_TTL, Duration::from_secs(45));

    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn test_fetch_opgg_versions_uses_3h_disk_ttl() {
    assert_eq!(crate::storage::VERSIONS_DISK_TTL_SECS, 3 * 3600);

    let dir = std::env::temp_dir().join(format!("schumazgg_versions_3h_{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();

    let disk_file = opgg_versions_file_path(&dir, "global");
    let now = crate::storage::now_unix_secs();

    // 1. 1h-old envelope (< 3h) -> disk hit, 0 network requests
    crate::storage::write_lz4_envelope_at(
        &disk_file,
        "16.25",
        &vec!["16.25".to_string(), "16.24".to_string()],
        now.saturating_sub(3600),
    )
    .unwrap();

    let mock_server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/versions_ttl_fresh/global/champions/ranked/versions"))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
            "data": ["16.26", "16.25"]
        })))
        .expect(0)
        .mount(&mock_server)
        .await;

    let client = reqwest::Client::new();
    let fresh_base = format!("{}/versions_ttl_fresh", mock_server.uri());
    let cached =
        fetch_opgg_versions_with_cache_dir(&client, &fresh_base, "global", Some(&dir)).await;
    assert_eq!(cached, vec!["16.25", "16.24"]);

    // 2. 4h-old envelope (> 3h, < 48h) -> must expire and refresh from network
    crate::storage::write_lz4_envelope_at(
        &disk_file,
        "16.25",
        &vec!["16.25".to_string(), "16.24".to_string()],
        now.saturating_sub(4 * 3600),
    )
    .unwrap();

    Mock::given(method("GET"))
        .and(path("/versions_ttl_stale/global/champions/ranked/versions"))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
            "data": ["16.26", "16.25"]
        })))
        .expect(1)
        .mount(&mock_server)
        .await;

    let stale_base = format!("{}/versions_ttl_stale", mock_server.uri());
    let refreshed =
        fetch_opgg_versions_with_cache_dir(&client, &stale_base, "global", Some(&dir)).await;
    assert_eq!(refreshed, vec!["16.26", "16.25"]);

    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn test_fetch_opgg_versions_emergency_fallback_derives_from_ddragon_without_hardcode() {
    let offline_server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path(
            "/versions_emergency_dd/global/champions/ranked/versions",
        ))
        .respond_with(ResponseTemplate::new(503))
        .mount(&offline_server)
        .await;
    Mock::given(method("GET"))
        .and(path(
            "/versions_emergency_empty/global/champions/ranked/versions",
        ))
        .respond_with(ResponseTemplate::new(503))
        .mount(&offline_server)
        .await;

    let client = reqwest::Client::new();

    let local_cache = TieredCache::new();
    let base_dd = format!("{}/versions_emergency_dd", offline_server.uri());
    let derived = fetch_opgg_versions_internal(
        &local_cache,
        &client,
        &base_dd,
        "global",
        None,
        Some("16.29.1"),
    )
    .await;
    assert_eq!(derived, vec!["16.29"]);

    let base_empty = format!("{}/versions_emergency_empty", offline_server.uri());
    let empty = fetch_opgg_versions_internal(
        &local_cache,
        &client,
        &base_empty,
        "global",
        None,
        Some(""),
    )
    .await;
    assert!(empty.is_empty());
}

#[test]
fn test_peek_latest_cached_opgg_version_enforces_ram_and_disk_ttl() {
    let dir = std::env::temp_dir().join(format!(
        "schumazgg_peek_opgg_ttl_{}",
        std::process::id()
    ));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();

    let cache = TieredCache::new();
    let rest_base = "https://peek-ttl-test.invalid/api";
    let region = "br";
    let cache_key = format!("{rest_base}:{region}");
    let disk_file = opgg_versions_file_path(&dir, region);
    let now = crate::storage::now_unix_secs();

    cache.insert_ram(cache_key, "16.25", vec!["16.25".to_string()]);
    crate::storage::write_lz4_envelope_at(
        &disk_file,
        "16.26",
        &vec!["16.26".to_string(), "16.25".to_string()],
        now.saturating_sub(60),
    )
    .unwrap();

    // 1. Fresh RAM entry takes precedence over disk.
    assert_eq!(
        peek_latest_cached_opgg_version_in(&cache, rest_base, region, Some(&dir), VERSIONS_CACHE_TTL, now),
        Some("16.25".to_string())
    );

    // 2. Expired RAM entry falls through to fresh disk envelope (< 3h).
    assert_eq!(
        peek_latest_cached_opgg_version_in(&cache, rest_base, region, Some(&dir), Duration::ZERO, now),
        Some("16.26".to_string())
    );

    // 3. Expired RAM + expired disk envelope (>= 3h) returns None instead of stale patch.
    assert_eq!(
        peek_latest_cached_opgg_version_in(
            &cache,
            rest_base,
            region,
            Some(&dir),
            Duration::ZERO,
            now + crate::storage::VERSIONS_DISK_TTL_SECS,
        ),
        None
    );

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn test_peek_latest_cached_opgg_version_promotes_disk_hit_with_remaining_ttl_and_ram_only_helper() {
    let dir = std::env::temp_dir().join(format!("schumazgg_peek_opgg_promote_{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();

    let cache = TieredCache::new();
    let (rest_base, region) = ("https://peek-promote-test.invalid/api", "global");
    let cache_key = format!("{rest_base}:{region}");
    let disk_file = opgg_versions_file_path(&dir, region);
    let now = crate::storage::now_unix_secs();

    // Envelope with 120s remaining (< 600s RAM TTL) on disk while RAM is empty.
    crate::storage::write_lz4_envelope_at(
        &disk_file,
        "16.27",
        &vec!["16.27".to_string(), "16.26".to_string()],
        now.saturating_sub(crate::storage::VERSIONS_DISK_TTL_SECS - 120),
    )
    .unwrap();

    // 1. RAM-only helper must NOT touch disk when RAM is cold.
    assert_eq!(peek_latest_cached_opgg_version_ram_in(&cache, rest_base, region, VERSIONS_CACHE_TTL), None);
    assert_eq!(cache.ram_len(), 0);

    // 2. Full peek hits fresh disk and promotes into RAM capped to remaining disk TTL (120s).
    assert_eq!(
        peek_latest_cached_opgg_version_in(&cache, rest_base, region, Some(&dir), VERSIONS_CACHE_TTL, now),
        Some("16.27".to_string())
    );
    let promoted = cache.get_ram(&cache_key, Some(VERSIONS_CACHE_TTL)).expect("promoted to RAM");
    assert_eq!(promoted.payload, vec!["16.27", "16.26"]);
    assert_eq!(promoted.max_ttl, Some(Duration::from_secs(120)));

    // 3. After removing disk file, both RAM-only and full peek serve from RAM and expire at +120s.
    std::fs::remove_file(&disk_file).unwrap();
    assert_eq!(
        peek_latest_cached_opgg_version_ram_in(&cache, rest_base, region, VERSIONS_CACHE_TTL),
        Some("16.27".to_string())
    );
    assert_eq!(
        peek_latest_cached_opgg_version_in(&cache, rest_base, region, Some(&dir), VERSIONS_CACHE_TTL, now),
        Some("16.27".to_string())
    );
    assert!(
        cache
            .get_ram_at(&cache_key, Some(VERSIONS_CACHE_TTL), promoted.cached_at + Duration::from_secs(120))
            .is_none()
    );

    // 4. Envelope with > ram_ttl remaining (2h) caps promoted max_ttl to VERSIONS_CACHE_TTL (10m).
    cache.clear_ram();
    crate::storage::write_lz4_envelope_at(&disk_file, "16.28", &vec!["16.28".to_string()], now.saturating_sub(3600))
        .unwrap();
    assert_eq!(
        peek_latest_cached_opgg_version_in(&cache, rest_base, region, Some(&dir), VERSIONS_CACHE_TTL, now),
        Some("16.28".to_string())
    );
    let capped = cache.get_ram(&cache_key, Some(VERSIONS_CACHE_TTL)).expect("2h hit promoted");
    assert_eq!(capped.max_ttl, Some(VERSIONS_CACHE_TTL));

    let _ = std::fs::remove_dir_all(&dir);
}
