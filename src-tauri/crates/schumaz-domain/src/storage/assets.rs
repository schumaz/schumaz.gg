#[path = "assets/codec.rs"]
mod codec;
#[path = "assets/fetcher.rs"]
mod fetcher;
#[path = "assets/persist.rs"]
mod persist;
#[path = "assets/singleflight.rs"]
mod singleflight;

use std::fs;
use std::future::Future;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::{Arc, OnceLock};
use std::time::SystemTime;

use bytes::Bytes;
use tokio::sync::Semaphore;

pub(crate) use self::codec::encode_base64_standard;
pub use self::codec::{
    decode_asset_request_segment, decode_base64_url, encode_asset_segment, encode_base64_url,
    extract_asset_extension, is_allowed_asset_url, mime_type_for_ext_or_bytes,
};
use self::fetcher::fetch_remote_asset;
use self::persist::{PendingAssetWrites, global_pending_writes};
pub use self::singleflight::AssetSingleflight;
use self::singleflight::{FlightStep, global_singleflight};
use super::paths::{force_touch_mtime_at, should_touch_mtime};
use super::{AppPaths, fnv1a_128_hex};

const MAX_SINGLEFLIGHT_RETRIES: usize = 3;
/// Caps concurrent blocking disk reads to prevent `spawn_blocking` thread spikes (2 MiB stack each).
const MAX_CONCURRENT_ASSET_DISK_READS: usize = 16;

static ASSET_DISK_READ_SEMAPHORE: OnceLock<Arc<Semaphore>> = OnceLock::new();

fn asset_disk_read_semaphore() -> &'static Arc<Semaphore> {
    ASSET_DISK_READ_SEMAPHORE
        .get_or_init(|| Arc::new(Semaphore::new(MAX_CONCURRENT_ASSET_DISK_READS)))
}

pub fn asset_cache_path(paths: &AppPaths, url: &str) -> PathBuf {
    let hash = fnv1a_128_hex(url);
    let ext = extract_asset_extension(url);
    paths.assets_dir.join(format!("{hash}.{ext}"))
}

fn read_cached_asset_and_touch(cache_path: &Path, ext: &str) -> Option<(Vec<u8>, &'static str)> {
    let mut file = fs::File::open(cache_path).ok()?;
    let meta = file.metadata().ok();
    let cap = meta.as_ref().map(|m| m.len() as usize).unwrap_or(0);
    let mut bytes = Vec::with_capacity(cap);
    file.read_to_end(&mut bytes).ok()?;
    drop(file);
    if bytes.is_empty() {
        return None;
    }
    if let Some(modified) = meta.and_then(|m| m.modified().ok()) {
        let now = SystemTime::now();
        if should_touch_mtime(modified, now) {
            force_touch_mtime_at(cache_path, now);
        }
    }
    let mime = mime_type_for_ext_or_bytes(ext, &bytes);
    Some((bytes, mime))
}

async fn read_cached_asset_async(
    cache_path: PathBuf,
    ext: &'static str,
) -> Option<(Vec<u8>, &'static str)> {
    let Ok(permit) = Arc::clone(asset_disk_read_semaphore()).acquire_owned().await else {
        return None;
    };
    tokio::task::spawn_blocking(move || {
        let _permit = permit;
        read_cached_asset_and_touch(&cache_path, ext)
    })
    .await
    .ok()
    .flatten()
}

pub(crate) fn invalidate_pending_asset_writes(assets_dir: &Path) {
    global_pending_writes().invalidate_dir(assets_dir);
}

pub async fn serve_cached_or_fetch_asset(
    paths: &AppPaths,
    client: &reqwest::Client,
    url: &str,
) -> Result<(Vec<u8>, &'static str), u16> {
    serve_cached_or_fetch_asset_with_policy(paths, client, url, false).await
}

async fn serve_cached_or_fetch_asset_with_policy(
    paths: &AppPaths,
    client: &reqwest::Client,
    url: &str,
    allow_unlisted_for_tests: bool,
) -> Result<(Vec<u8>, &'static str), u16> {
    serve_cached_or_fetch_asset_with_scheduler(
        global_singleflight(),
        global_pending_writes(),
        paths,
        client,
        url,
        allow_unlisted_for_tests,
        |pending_store, cache_path, bytes, mime| {
            pending_store.schedule_write(cache_path, bytes, mime);
        },
    )
    .await
}

async fn serve_cached_or_fetch_asset_with_scheduler<S>(
    flight: &AssetSingleflight,
    pending: &Arc<PendingAssetWrites>,
    paths: &AppPaths,
    client: &reqwest::Client,
    url: &str,
    allow_unlisted_for_tests: bool,
    schedule_persist: S,
) -> Result<(Vec<u8>, &'static str), u16>
where
    S: FnMut(&Arc<PendingAssetWrites>, PathBuf, Bytes, &'static str),
{
    serve_cached_or_fetch_asset_with_hooks(
        flight,
        pending,
        paths,
        client,
        url,
        allow_unlisted_for_tests,
        read_cached_asset_async,
        schedule_persist,
    )
    .await
}

#[allow(clippy::too_many_arguments)]
async fn serve_cached_or_fetch_asset_with_hooks<R, RFut, S>(
    flight: &AssetSingleflight,
    pending: &Arc<PendingAssetWrites>,
    paths: &AppPaths,
    client: &reqwest::Client,
    url: &str,
    allow_unlisted_for_tests: bool,
    mut read_disk: R,
    mut schedule_persist: S,
) -> Result<(Vec<u8>, &'static str), u16>
where
    R: FnMut(PathBuf, &'static str) -> RFut,
    RFut: Future<Output = Option<(Vec<u8>, &'static str)>>,
    S: FnMut(&Arc<PendingAssetWrites>, PathBuf, Bytes, &'static str),
{
    if !allow_unlisted_for_tests && !is_allowed_asset_url(url) {
        return Err(403);
    }

    let ext = extract_asset_extension(url);
    let cache_path = asset_cache_path(paths, url);

    // Check in-memory pending writes before singleflight; coalesce disk reads inside singleflight
    // so cold misses probe disk once and concurrent warm icon loads share a single read.
    if let Some((bytes, mime)) = pending.get(&cache_path) {
        crate::logging::metrics::record_cache_ram_hit();
        return Ok((bytes.to_vec(), mime));
    }

    let key = (cache_path.clone(), url.to_string());

    for _ in 0..MAX_SINGLEFLIGHT_RETRIES {
        match flight.acquire_or_subscribe(&key) {
            FlightStep::Wait(mut rx) => {
                loop {
                    if let Some(result) = rx.borrow_and_update().clone() {
                        return match result {
                            Ok((bytes, mime)) => {
                                crate::logging::metrics::record_cache_ram_hit();
                                Ok((bytes.to_vec(), mime))
                            }
                            Err(status) => Err(status),
                        };
                    }
                    if rx.changed().await.is_err() {
                        break;
                    }
                }
                if let Some((bytes, mime)) = pending.get(&cache_path) {
                    crate::logging::metrics::record_cache_ram_hit();
                    return Ok((bytes.to_vec(), mime));
                }
            }
            FlightStep::Lead(guard) => {
                if let Some((bytes, mime)) = pending.get(&cache_path) {
                    crate::logging::metrics::record_cache_ram_hit();
                    guard.complete_with(|| Ok((bytes.clone(), mime)));
                    return Ok((bytes.to_vec(), mime));
                }

                if let Some((bytes, mime)) = read_disk(cache_path.clone(), ext).await {
                    crate::logging::metrics::record_cache_disk_hit();
                    guard.complete_with(|| Ok((Bytes::copy_from_slice(&bytes), mime)));
                    return Ok((bytes, mime));
                }

                let result = fetch_remote_asset(client, url, ext).await;
                if let Ok((bytes, mime)) = &result {
                    schedule_persist(pending, cache_path.clone(), bytes.clone(), mime);
                }
                guard.complete_with(|| result.clone());
                return result.map(|(bytes, mime)| (bytes.to_vec(), mime));
            }
        }
    }

    Err(502)
}

#[cfg(test)]
#[path = "assets/assets_tests.rs"]
mod tests;

#[cfg(test)]
#[path = "assets/singleflight_tests.rs"]
mod singleflight_tests;
