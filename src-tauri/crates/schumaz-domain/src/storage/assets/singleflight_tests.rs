use super::*;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Duration;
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
        "schumazgg_assets_sf_test_{}_{}",
        std::process::id(),
        suffix
    ));
    let _ = fs::remove_dir_all(&dir);
    dir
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
async fn test_singleflight_coalesces_warm_disk_reads_and_avoids_double_cold_probe() {
    let dir = temp_assets_dir("disk_coalesce");
    let paths = AppPaths::from_root(dir.clone());
    paths.ensure_dirs().unwrap();
    let mock_server = MockServer::start().await;
    let fake_png: Vec<u8> = vec![0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 5, 4, 3, 2];

    Mock::given(method("GET"))
        .and(path("/cdn/spell/SummonerFlash.png"))
        .respond_with(ResponseTemplate::new(200).set_body_bytes(fake_png.clone()))
        .expect(1)
        .mount(&mock_server)
        .await;

    let client = reqwest::Client::new();
    let url = format!("{}/cdn/spell/SummonerFlash.png", mock_server.uri());
    let cache_path = asset_cache_path(&paths, &url);
    let flight = Arc::new(AssetSingleflight::default());
    let pending = Arc::new(PendingAssetWrites::new());

    // 1. Cold miss probes disk exactly once (inside singleflight), never twice.
    let cold_probes = Arc::new(AtomicUsize::new(0));
    let cold_res = serve_cached_or_fetch_asset_with_hooks(
        &flight,
        &pending,
        &paths,
        &client,
        &url,
        true,
        |p, ext| {
            let c = Arc::clone(&cold_probes);
            async move {
                c.fetch_add(1, Ordering::SeqCst);
                read_cached_asset_async(p, ext).await
            }
        },
        |store, dst, bytes, mime| {
            store.schedule_write(dst, bytes, mime);
        },
    )
    .await
    .unwrap();
    assert_eq!(cold_res, (fake_png.clone(), "image/png"));
    assert_eq!(cold_probes.load(Ordering::SeqCst), 1);

    pending.wait_for_path(&cache_path).await;
    assert!(pending.get(&cache_path).is_none() && cache_path.exists());

    // 2. Concurrent warm disk hits coalesce into a single disk read via singleflight.
    let warm_reads = Arc::new(AtomicUsize::new(0));
    let mut join_set = JoinSet::new();
    for _ in 0..8 {
        let (p, c, u, f, pend, r) = (
            paths.clone(),
            client.clone(),
            url.clone(),
            Arc::clone(&flight),
            Arc::clone(&pending),
            Arc::clone(&warm_reads),
        );
        join_set.spawn(async move {
            serve_cached_or_fetch_asset_with_hooks(
                &f,
                &pend,
                &p,
                &c,
                &u,
                true,
                |path, ext| {
                    let ctr = Arc::clone(&r);
                    async move {
                        ctr.fetch_add(1, Ordering::SeqCst);
                        tokio::time::sleep(Duration::from_millis(60)).await;
                        read_cached_asset_async(path, ext).await
                    }
                },
                |store, dst, bytes, mime| {
                    store.schedule_write(dst, bytes, mime);
                },
            )
            .await
        });
    }
    while let Some(res) = join_set.join_next().await {
        assert_eq!(res.unwrap().unwrap(), (fake_png.clone(), "image/png"));
    }
    assert_eq!(warm_reads.load(Ordering::SeqCst), 1);

    mock_server.verify().await;
    let _ = fs::remove_dir_all(&dir);
}
