use super::*;
use crate::build_provider::cache::build_ram_enrichment_stamp;
use crate::models::{
    AppLocale, ChampionMetadata, FlashKeyPreference, ItemBlock, QUEUE_ARAM, QUEUE_ARENA,
    QUEUE_SOLO_DUO,
};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;
use wiremock::matchers::{method, path};
use wiremock::{Mock, MockServer, ResponseTemplate};

static TEST_DIR_COUNTER: AtomicU64 = AtomicU64::new(1);

fn unique_temp_dir(prefix: &str) -> PathBuf {
    let seq = TEST_DIR_COUNTER.fetch_add(1, Ordering::Relaxed);
    let dir = std::env::temp_dir().join(format!(
        "schumazgg_{prefix}_{}_{seq}",
        std::process::id()
    ));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn test_ddragon_cache() -> DataDragonCache {
    let mut champions = HashMap::new();
    champions.insert(
        103,
        ChampionMetadata {
            champion_id: 103,
            key_name: "Ahri".to_string(),
            display_name: "Ahri".to_string(),
            icon_url: "https://example.com/ahri.png".to_string(),
        },
    );
    DataDragonCache {
        version: "16.22.1".to_string(),
        champions,
        runes: HashMap::new(),
        spells: HashMap::new(),
        ..Default::default()
    }
}

fn sample_build(champion_id: i32, patch: &str) -> ChampionBuild {
    ChampionBuild {
        champion_id,
        champion_name: "Ahri".to_string(),
        active_patch: patch.to_string(),
        item_blocks: vec![ItemBlock {
            title: "Core".to_string(),
            item_ids: vec![6655, 4645, 3089],
            ..Default::default()
        }],
        ..Default::default()
    }
}

#[tokio::test]
async fn test_prewarm_promotes_fresh_disk_build_and_avoids_network_on_resolve() {
    let dir = unique_temp_dir("prewarm_fresh");
    let now = 2_000_000_000u64;
    let ddragon = test_ddragon_cache();
    let base = "http://prewarm.local/ranked";
    let mcp = "http://prewarm.local/mcp";

    let query = BuildQuery::new(103, QUEUE_SOLO_DUO)
        .with_filters(Some("mid"), Some("emerald_plus"), Some("global"), None)
        .with_endpoints(base, mcp)
        .with_patch_48h_protection(false)
        .with_locale(AppLocale::PtBr)
        .with_flash_key(FlashKeyPreference::F)
        .with_builds_dir(Some(&dir))
        .with_now_unix(now);

    let key = query.cache_key();
    let caches = build_provider_caches();
    caches.builds.remove_ram(&key);

    let disk_path = query.cache_file_path(&dir);
    let stored = sample_build(103, "16.22");
    crate::storage::write_lz4_envelope_at(&disk_path, "16.22", &stored, now - 120).unwrap();

    // 1. Cold RAM + fresh disk -> promotes to L1 RAM with matching enrichment stamp.
    assert!(
        prewarm_cached_build_from_disk_with_latest(&query, Some(Some("16.22")), &ddragon).await
    );
    let entry = caches
        .builds
        .get_ram(&key, Some(BUILD_CACHE_TTL))
        .expect("prewarmed build must be present in L1 RAM");
    assert_eq!(entry.patch, "16.22");
    assert_eq!(
        entry.stamp,
        build_ram_enrichment_stamp(&ddragon.version, AppLocale::PtBr, FlashKeyPreference::F)
    );

    // 2. Subsequent call is an immediate L1 RAM hit (returns false without touching disk).
    std::fs::remove_file(&disk_path).unwrap();
    assert!(
        !prewarm_cached_build_from_disk_with_latest(&query, Some(Some("16.22")), &ddragon).await
    );

    // 3. Real build resolution hits L1 RAM with ZERO HTTP calls.
    let mock_server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/prewarm_zero_http/global/champions/ranked/103/mid"))
        .respond_with(ResponseTemplate::new(500))
        .expect(0)
        .mount(&mock_server)
        .await;
    let mock_base = format!("{}/prewarm_zero_http", mock_server.uri());
    let mock_mcp = format!("{}/prewarm_zero_http/mcp", mock_server.uri());
    let mock_query = query
        .clone()
        .with_endpoints(&mock_base, &mock_mcp)
        .with_builds_dir(Some(&dir));
    caches.builds.remove_ram(&mock_query.cache_key());
    crate::storage::write_lz4_envelope_at(&mock_query.cache_file_path(&dir), "16.22", &stored, now - 60)
        .unwrap();
    assert!(
        prewarm_cached_build_from_disk_with_latest(&mock_query, Some(Some("16.22")), &ddragon)
            .await
    );
    let resolved = resolve_recommended_build(&reqwest::Client::new(), &mock_query, &ddragon, None)
        .await
        .unwrap();
    assert_eq!(resolved.active_patch, "16.22");
    assert_eq!(resolved.item_blocks[0].item_ids, vec![6655, 4645, 3089]);

    caches.builds.remove_ram(&key);
    caches.builds.remove_ram(&mock_query.cache_key());
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn test_prewarm_rejects_miss_expired_stale_patch_and_wrong_locale() {
    let dir = unique_temp_dir("prewarm_reject");
    let now = 2_000_000_000u64;
    let ddragon = test_ddragon_cache();
    let base = "http://prewarm.local/reject";
    let mcp = "http://prewarm.local/reject_mcp";

    let query = BuildQuery::new(103, QUEUE_ARAM)
        .with_endpoints(base, mcp)
        .with_patch_48h_protection(false)
        .with_locale(AppLocale::PtBr)
        .with_builds_dir(Some(&dir))
        .with_now_unix(now);
    let key = query.cache_key();
    let caches = build_provider_caches();
    caches.builds.remove_ram(&key);

    // 1. Disk miss returns false immediately without populating RAM.
    assert!(
        !prewarm_cached_build_from_disk_with_latest(&query, Some(Some("16.22")), &ddragon).await
    );
    assert!(caches.builds.get_ram(&key, Some(BUILD_CACHE_TTL)).is_none());

    // 2. Expired (>48h) disk envelope is rejected.
    let disk_path = query.cache_file_path(&dir);
    let stored = sample_build(103, "16.22");
    crate::storage::write_lz4_envelope_at(&disk_path, "16.22", &stored, 1).unwrap();
    assert!(
        !prewarm_cached_build_from_disk_with_latest(&query, Some(Some("16.22")), &ddragon).await
    );
    assert!(caches.builds.get_ram(&key, Some(BUILD_CACHE_TTL)).is_none());

    // 3. Fresh envelope with outdated patch is rejected when known_latest moved ahead.
    crate::storage::write_lz4_envelope_at(&disk_path, "16.21", &sample_build(103, "16.21"), now - 60)
        .unwrap();
    assert!(
        !prewarm_cached_build_from_disk_with_latest(&query, Some(Some("16.22")), &ddragon).await
    );
    assert!(caches.builds.get_ram(&key, Some(BUILD_CACHE_TTL)).is_none());

    // 4. Different locale does not read pt_BR envelope.
    let en_query = query.clone().with_locale(AppLocale::EnUs);
    caches.builds.remove_ram(&en_query.cache_key());
    assert!(
        !prewarm_cached_build_from_disk_with_latest(&en_query, Some(Some("16.21")), &ddragon).await
    );
    assert!(
        caches
            .builds
            .get_ram(&en_query.cache_key(), Some(BUILD_CACHE_TTL))
            .is_none()
    );

    // 5. Invalid champion_id is ignored immediately.
    let invalid = BuildQuery::new(0, QUEUE_ARAM).with_builds_dir(Some(&dir));
    assert!(!prewarm_cached_build_from_disk_with_latest(&invalid, Some(None), &ddragon).await);

    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn test_prewarm_promotes_fresh_arena_disk_build() {
    let dir = unique_temp_dir("prewarm_arena");
    let now = 2_000_000_000u64;
    let ddragon = test_ddragon_cache();
    let base = "http://prewarm.local/arena";
    let mcp = "http://prewarm.local/arena_mcp";

    let query = BuildQuery::new(103, QUEUE_ARENA)
        .with_filters(None, None, None, Some("16.22"))
        .with_endpoints(base, mcp)
        .with_patch_48h_protection(false)
        .with_locale(AppLocale::EnUs)
        .with_builds_dir(Some(&dir))
        .with_now_unix(now);

    let key = arena_build_cache_key(base, 103, Some("16.22"), false, AppLocale::EnUs);
    let caches = build_provider_caches();
    caches.arena_builds.remove_ram(&key);

    let disk_path = arena_build_file_path(&dir, 103, Some("16.22"), false, AppLocale::EnUs);
    crate::storage::write_lz4_envelope_at(&disk_path, "16.22", &sample_build(103, "16.22"), now - 30)
        .unwrap();

    assert!(prewarm_cached_build_from_disk_with_latest(&query, Some(None), &ddragon).await);
    let entry = caches
        .arena_builds
        .get_ram(&key, Some(ARENA_BUILD_CACHE_TTL))
        .expect("Arena build must be promoted to arena_builds L1 RAM");
    assert_eq!(entry.patch, "16.22");
    assert_eq!(
        entry.stamp,
        build_ram_enrichment_stamp(&ddragon.version, AppLocale::EnUs, FlashKeyPreference::D)
    );

    // Second call skips disk via L1 RAM fast-path even after file deletion.
    std::fs::remove_file(&disk_path).unwrap();
    assert!(!prewarm_cached_build_from_disk_with_latest(&query, Some(None), &ddragon).await);

    // Auto-patch Arena envelope is rejected if known_latest moved ahead.
    caches.arena_builds.remove_ram(&key);
    let auto_query = query.clone().with_filters(None, None, None, None);
    let auto_key = arena_build_cache_key(base, 103, None, false, AppLocale::EnUs);
    caches.arena_builds.remove_ram(&auto_key);
    let auto_disk = arena_build_file_path(&dir, 103, None, false, AppLocale::EnUs);
    crate::storage::write_lz4_envelope_at(
        &auto_disk,
        "16.21",
        &sample_build(103, "16.21"),
        now - 30,
    )
    .unwrap();
    assert!(
        !prewarm_cached_build_from_disk_with_latest(&auto_query, Some(Some("16.22")), &ddragon)
            .await
    );
    assert!(
        caches
            .arena_builds
            .get_ram(&auto_key, Some(ARENA_BUILD_CACHE_TTL))
            .is_none()
    );

    // Expired Arena envelope is also rejected.
    crate::storage::write_lz4_envelope_at(&auto_disk, "16.22", &sample_build(103, "16.22"), 1)
        .unwrap();
    assert!(
        !prewarm_cached_build_from_disk_with_latest(&auto_query, Some(Some("16.22")), &ddragon)
            .await
    );
    assert!(
        caches
            .arena_builds
            .get_ram(&auto_key, Some(ARENA_BUILD_CACHE_TTL))
            .is_none()
    );

    caches.arena_builds.remove_ram(&key);
    caches.arena_builds.remove_ram(&auto_key);
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn test_prewarm_does_not_block_in_flight_singleflight_network_fetch() {
    let dir = unique_temp_dir("prewarm_nonblocking_sf");
    let now = 2_000_000_000u64;
    let ddragon = test_ddragon_cache();
    let base = "http://prewarm.local/sf_nonblocking";
    let mcp = "http://prewarm.local/sf_nonblocking_mcp";

    let query = BuildQuery::new(103, QUEUE_SOLO_DUO)
        .with_filters(Some("mid"), None, None, Some("16.22"))
        .with_endpoints(base, mcp)
        .with_patch_48h_protection(false)
        .with_locale(AppLocale::PtBr)
        .with_builds_dir(Some(&dir))
        .with_now_unix(now);

    let key = query.cache_key();
    let caches = build_provider_caches();
    caches.builds.remove_ram(&key);

    let (started_tx, started_rx) = tokio::sync::oneshot::channel();
    let (release_tx, release_rx) = tokio::sync::oneshot::channel();
    let key_for_flight = key.clone();
    let flight_task = tokio::spawn(async move {
        let mut started_tx = Some(started_tx);
        let mut release_rx = Some(release_rx);
        let _ = build_provider_caches()
            .builds
            .coalesce(key_for_flight, move || {
                let s = started_tx.take();
                let r = release_rx.take();
                async move {
                    if let Some(tx) = s {
                        let _ = tx.send(());
                    }
                    if let Some(rx) = r {
                        let _ = rx.await;
                    }
                    Ok(sample_build(103, "16.22"))
                }
            })
            .await;
    });

    started_rx.await.unwrap();

    // While network Singleflight is actively blocked on `key`, prewarm MUST NOT wait on it.
    let prewarm_res = tokio::time::timeout(
        Duration::from_secs(1),
        prewarm_cached_build_from_disk_with_latest(&query, Some(None), &ddragon),
    )
    .await
    .expect("prewarm must not block on in-flight network Singleflight");
    assert!(!prewarm_res);

    let _ = release_tx.send(());
    flight_task.await.unwrap();
    caches.builds.remove_ram(&key);
    let _ = std::fs::remove_dir_all(&dir);
}
