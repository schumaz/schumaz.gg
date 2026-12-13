use super::*;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Duration;
use tokio::sync::{Mutex as AsyncMutex, oneshot};
use tokio::task::JoinSet;
use wiremock::matchers::{method, path};
use wiremock::{Mock, MockServer, ResponseTemplate};

async fn serve_with_test_stores(
    flight: &AssetSingleflight,
    pending: &Arc<PendingAssetWrites>,
    paths: &AppPaths,
    client: &reqwest::Client,
    url: &str,
) -> Result<(Vec<u8>, &'static str), u16> {
    serve_cached_or_fetch_asset_with_scheduler(
        flight,
        pending,
        paths,
        client,
        url,
        true,
        |pending_store, cache_path, bytes, mime| {
            pending_store.schedule_write(cache_path, bytes, mime);
        },
    )
    .await
}

fn temp_assets_dir(suffix: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "schumazgg_assets_test_{}_{}",
        std::process::id(),
        suffix
    ));
    let _ = fs::remove_dir_all(&dir);
    dir
}

#[test]
fn test_asset_segment_roundtrip_and_allowlist() {
    let url = "https://ddragon.leagueoflegends.com/cdn/img/champion/splash/Ahri_27.jpg?v=1";
    let seg = encode_asset_segment(url);
    assert!(seg.starts_with("v1_"));
    assert!(seg.ends_with(".jpg"));
    assert!(!seg.contains('/'));

    let decoded = decode_asset_request_segment(&format!("/{seg}")).unwrap();
    assert_eq!(decoded, url);

    assert!(is_allowed_asset_url(url));
    assert!(is_allowed_asset_url(
        "https://raw.communitydragon.org/latest/plugins/rcp-fe-lol-shared-components/global/default/images/emerald.png"
    ));
    assert!(!is_allowed_asset_url(
        "https://opgg-static.akamaized.net/meta/images/lol/latest/perk/8112.png"
    ));
    assert!(!is_allowed_asset_url(
        "https://evil.example.com/payload.png"
    ));
    assert!(!is_allowed_asset_url("file:///C:/Windows/win.ini"));
}

#[test]
fn test_base64_encoders_handle_padding_and_alphabets() {
    assert_eq!(encode_base64_standard(b""), "");
    assert_eq!(encode_base64_standard(b"f"), "Zg==");
    assert_eq!(encode_base64_standard(b"fo"), "Zm8=");
    assert_eq!(encode_base64_standard(b"foo"), "Zm9v");
    assert_eq!(encode_base64_standard(&[0xfb, 0xff, 0xbf]), "+/+/");

    assert_eq!(encode_base64_url(b""), "");
    assert_eq!(encode_base64_url(b"f"), "Zg");
    assert_eq!(encode_base64_url(b"fo"), "Zm8");
    assert_eq!(encode_base64_url(b"foo"), "Zm9v");
    assert_eq!(encode_base64_url(&[0xfb, 0xff, 0xbf]), "-_-_");
    assert_eq!(
        decode_base64_url(&encode_base64_url(&[0xfb, 0xff, 0xbf, 0x00, 0x01])),
        Some(vec![0xfb, 0xff, 0xbf, 0x00, 0x01])
    );
}

#[tokio::test]
async fn test_serve_cached_or_fetch_asset_caches_on_disk_and_blocks_disallowed() {
    let dir = temp_assets_dir("basic");
    let paths = AppPaths::from_root(dir.clone());
    paths.ensure_dirs().unwrap();

    let mock_server = MockServer::start().await;
    let fake_png: Vec<u8> = vec![0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 1, 2, 3, 4];

    Mock::given(method("GET"))
        .and(path("/cdn/splash/Ahri_0.jpg"))
        .respond_with(ResponseTemplate::new(200).set_body_bytes(fake_png.clone()))
        .expect(1)
        .mount(&mock_server)
        .await;

    let client = reqwest::Client::new();
    let url = format!("{}/cdn/splash/Ahri_0.jpg", mock_server.uri());

    // Public function rejects non-allowlisted hosts
    let forbidden = serve_cached_or_fetch_asset(&paths, &client, &url).await;
    assert_eq!(forbidden, Err(403));

    // Internal test-policy helper fetches once, persists asynchronously, then hits cache on second call
    let (b1, m1) = serve_cached_or_fetch_asset_with_policy(&paths, &client, &url, true)
        .await
        .unwrap();
    assert_eq!(b1, fake_png);
    assert_eq!(m1, "image/jpeg");
    let cache_path = asset_cache_path(&paths, &url);
    global_pending_writes().wait_for_path(&cache_path).await;
    assert!(cache_path.exists());

    let (b2, m2) = serve_cached_or_fetch_asset_with_policy(&paths, &client, &url, true)
        .await
        .unwrap();
    assert_eq!(b2, fake_png);
    assert_eq!(m2, "image/jpeg");

    mock_server.verify().await;
    let _ = fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn test_singleflight_coalesces_concurrent_cold_cache_requests() {
    let dir = temp_assets_dir("singleflight_ok");
    let paths = AppPaths::from_root(dir.clone());
    paths.ensure_dirs().unwrap();

    let mock_server = MockServer::start().await;
    let fake_img: Vec<u8> = vec![0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 9, 8, 7, 6];

    Mock::given(method("GET"))
        .and(path("/cdn/champion/Ahri.png"))
        .respond_with(
            ResponseTemplate::new(200)
                .set_body_bytes(fake_img.clone())
                .set_delay(Duration::from_millis(80)),
        )
        .expect(1)
        .mount(&mock_server)
        .await;

    let client = reqwest::Client::new();
    let url = format!("{}/cdn/champion/Ahri.png", mock_server.uri());
    let flight = Arc::new(AssetSingleflight::default());
    let pending = Arc::new(PendingAssetWrites::new());

    let mut join_set = JoinSet::new();
    for _ in 0..8 {
        let paths_c = paths.clone();
        let client_c = client.clone();
        let url_c = url.clone();
        let flight_c = Arc::clone(&flight);
        let pending_c = Arc::clone(&pending);
        join_set.spawn(async move {
            serve_with_test_stores(&flight_c, &pending_c, &paths_c, &client_c, &url_c).await
        });
    }

    let mut results = Vec::new();
    while let Some(res) = join_set.join_next().await {
        results.push(res.unwrap());
    }

    assert_eq!(results.len(), 8);
    for res in results {
        let (bytes, mime) = res.unwrap();
        assert_eq!(bytes, fake_img);
        assert_eq!(mime, "image/png");
    }

    pending.wait_for_dir(&paths.assets_dir).await;
    assert!(asset_cache_path(&paths, &url).exists());
    mock_server.verify().await;
    let _ = fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn test_singleflight_coalesces_errors_and_allows_subsequent_retry() {
    let dir = temp_assets_dir("singleflight_err");
    let paths = AppPaths::from_root(dir.clone());
    paths.ensure_dirs().unwrap();

    let mock_server = MockServer::start().await;

    Mock::given(method("GET"))
        .and(path("/cdn/champion/Missing.png"))
        .respond_with(ResponseTemplate::new(404).set_delay(Duration::from_millis(60)))
        .expect(2)
        .mount(&mock_server)
        .await;

    let client = reqwest::Client::new();
    let url = format!("{}/cdn/champion/Missing.png", mock_server.uri());
    let flight = Arc::new(AssetSingleflight::default());
    let pending = Arc::new(PendingAssetWrites::new());

    let mut join_set = JoinSet::new();
    for _ in 0..4 {
        let paths_c = paths.clone();
        let client_c = client.clone();
        let url_c = url.clone();
        let flight_c = Arc::clone(&flight);
        let pending_c = Arc::clone(&pending);
        join_set.spawn(async move {
            serve_with_test_stores(&flight_c, &pending_c, &paths_c, &client_c, &url_c).await
        });
    }

    while let Some(res) = join_set.join_next().await {
        assert_eq!(res.unwrap(), Err(404));
    }

    // In-flight entry was cleared after completion, so a later call performs a fresh attempt.
    let retry = serve_with_test_stores(&flight, &pending, &paths, &client, &url).await;
    assert_eq!(retry, Err(404));

    mock_server.verify().await;
    let _ = fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn test_fetch_asset_retries_transient_503_and_caches_on_recovery() {
    let dir = temp_assets_dir("retry_503");
    let paths = AppPaths::from_root(dir.clone());
    paths.ensure_dirs().unwrap();

    let mock_server = MockServer::start().await;
    let fake_png: Vec<u8> = vec![0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 4, 3, 2, 1];

    Mock::given(method("GET"))
        .and(path("/cdn/augments/Deft_small.png"))
        .respond_with(ResponseTemplate::new(503))
        .up_to_n_times(1)
        .expect(1)
        .mount(&mock_server)
        .await;
    Mock::given(method("GET"))
        .and(path("/cdn/augments/Deft_small.png"))
        .respond_with(ResponseTemplate::new(200).set_body_bytes(fake_png.clone()))
        .expect(1)
        .mount(&mock_server)
        .await;

    let client = reqwest::Client::new();
    let url = format!("{}/cdn/augments/Deft_small.png", mock_server.uri());
    let (bytes, mime) = serve_cached_or_fetch_asset_with_policy(&paths, &client, &url, true)
        .await
        .unwrap();

    assert_eq!(bytes, fake_png);
    assert_eq!(mime, "image/png");
    let cache_path = asset_cache_path(&paths, &url);
    global_pending_writes().wait_for_path(&cache_path).await;
    assert!(cache_path.exists());

    mock_server.verify().await;
    let _ = fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn test_asset_delivery_does_not_wait_for_disk_write_and_serves_pending_from_ram() {
    let dir = temp_assets_dir("decoupled_bg_write");
    let paths = AppPaths::from_root(dir.clone());
    paths.ensure_dirs().unwrap();

    let mock_server = MockServer::start().await;
    let fake_png: Vec<u8> = vec![0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 7, 7, 7, 7];

    Mock::given(method("GET"))
        .and(path("/cdn/items/3089.png"))
        .respond_with(ResponseTemplate::new(200).set_body_bytes(fake_png.clone()))
        .expect(1)
        .mount(&mock_server)
        .await;

    let client = reqwest::Client::new();
    let url = format!("{}/cdn/items/3089.png", mock_server.uri());
    let cache_path = asset_cache_path(&paths, &url);
    let flight = AssetSingleflight::default();
    let pending = Arc::new(PendingAssetWrites::new());

    let (release_tx, release_rx) = oneshot::channel::<()>();
    let release_rx = Arc::new(AsyncMutex::new(Some(release_rx)));
    let write_invocations = Arc::new(AtomicUsize::new(0));

    let (b1, m1) = serve_cached_or_fetch_asset_with_scheduler(
        &flight,
        &pending,
        &paths,
        &client,
        &url,
        true,
        |pending_store, dst, bytes, mime| {
            let rx_slot = Arc::clone(&release_rx);
            let counter = Arc::clone(&write_invocations);
            pending_store.schedule_write_with(dst, bytes, mime, move |path, payload| async move {
                counter.fetch_add(1, Ordering::SeqCst);
                if let Some(rx) = rx_slot.lock().await.take() {
                    let _ = rx.await;
                }
                crate::storage::atomic_write_async(&path, payload).await
            });
        },
    )
    .await
    .unwrap();

    // Bytes are delivered immediately even while background atomic_write is still blocked.
    assert_eq!(b1, fake_png);
    assert_eq!(m1, "image/png");
    assert!(!cache_path.exists());
    assert!(pending.get(&cache_path).is_some());

    // A follow-up request while disk persistence is still in-flight hits pending RAM (no 2nd HTTP).
    let (b2, m2) = serve_with_test_stores(&flight, &pending, &paths, &client, &url)
        .await
        .unwrap();
    assert_eq!(b2, fake_png);
    assert_eq!(m2, "image/png");
    assert!(!cache_path.exists());

    // Unblock background persistence and verify linearizable handoff from RAM to disk.
    let _ = release_tx.send(());
    pending.wait_for_path(&cache_path).await;
    assert_eq!(write_invocations.load(Ordering::SeqCst), 1);
    assert!(pending.get(&cache_path).is_none());
    assert_eq!(pending.queued_bytes(), 0);
    assert_eq!(fs::read(&cache_path).unwrap(), fake_png);

    // Subsequent request after background write completes hits disk cache (still 1 HTTP call).
    let (b3, m3) = serve_with_test_stores(&flight, &pending, &paths, &client, &url)
        .await
        .unwrap();
    assert_eq!(b3, fake_png);
    assert_eq!(m3, "image/png");

    mock_server.verify().await;
    let _ = fs::remove_dir_all(&dir);
}
