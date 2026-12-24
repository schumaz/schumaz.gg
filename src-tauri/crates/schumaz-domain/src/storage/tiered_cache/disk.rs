use std::hash::Hash;
use std::path::Path;
use std::sync::{Arc, Mutex};

use serde::Serialize;
use serde::de::DeserializeOwned;

use super::TieredCache;
use crate::storage::lz4_cache::{
    CacheEnvelope, encode_lz4_envelope_at, read_lz4_envelope, write_lz4_envelope,
    write_lz4_envelope_at,
};
use crate::storage::paths::{atomic_write_with_producer_async, now_unix_secs};

impl<K, V> TieredCache<K, V>
where
    K: Eq + Hash + Clone,
    V: Clone + DeserializeOwned,
{
    /// Synchronously reads and decompresses an L2 `.lz4` cache envelope.
    ///
    /// Async callers must prefer [`Self::read_disk_async`] to avoid blocking Tokio worker threads.
    pub fn read_disk(&self, path: &Path) -> Option<CacheEnvelope<V>> {
        read_lz4_envelope::<V>(path)
    }
}

impl<K, V> TieredCache<K, V>
where
    K: Eq + Hash + Clone,
    V: Clone + DeserializeOwned + Send + 'static,
{
    /// Reads and decompresses an L2 `.lz4` cache envelope via `tokio::task::spawn_blocking`
    /// so async worker threads never perform synchronous disk I/O or decompression.
    pub async fn read_disk_async(&self, path: &Path) -> Option<CacheEnvelope<V>> {
        let path_buf = path.to_path_buf();
        tokio::task::spawn_blocking(move || read_lz4_envelope::<V>(&path_buf))
            .await
            .ok()
            .flatten()
    }
}

impl<K, V> TieredCache<K, V>
where
    K: Eq + Hash + Clone,
    V: Clone + Serialize,
{
    /// Synchronously encodes and atomically writes an L2 `.lz4` cache envelope.
    ///
    /// Async callers must prefer [`Self::write_disk_async`] to avoid blocking Tokio worker threads.
    pub fn write_disk(&self, path: &Path, patch: &str, payload: &V) -> Result<(), String> {
        write_lz4_envelope(path, patch, payload)
    }

    /// Synchronously writes an L2 `.lz4` cache envelope with an explicit `created_at_unix`.
    ///
    /// Async callers must prefer [`Self::write_disk_at_async`].
    pub fn write_disk_at(
        &self,
        path: &Path,
        patch: &str,
        payload: &V,
        created_at_unix: u64,
    ) -> Result<(), String> {
        write_lz4_envelope_at(path, patch, payload, created_at_unix)
    }
}

impl<K, V> TieredCache<K, V>
where
    K: Eq + Hash + Clone,
    V: Clone + Serialize + Send + 'static,
{
    /// Serializes, LZ4-compresses, and atomically writes an L2 cache envelope on Tokio's blocking
    /// pool with non-blocking async retry backoffs for transient Windows rename locks.
    pub async fn write_disk_async(
        &self,
        path: &Path,
        patch: &str,
        payload: &V,
    ) -> Result<(), String> {
        self.write_disk_at_async(path, patch, payload, now_unix_secs())
            .await
    }

    /// Async counterpart to [`Self::write_disk_at`] with an explicit `created_at_unix` timestamp.
    pub async fn write_disk_at_async(
        &self,
        path: &Path,
        patch: &str,
        payload: &V,
        created_at_unix: u64,
    ) -> Result<(), String> {
        let patch_owned = patch.to_string();
        let payload_owned = payload.clone();
        atomic_write_with_producer_async(path, move || {
            encode_lz4_envelope_at(&patch_owned, &payload_owned, created_at_unix)
        })
        .await
    }

    /// Async disk write that borrows `patch` and `payload` on the blocking encoder thread and
    /// hands ownership back afterward so the caller can move them directly into L1 RAM without
    /// a second deep clone.
    pub(super) async fn write_disk_returning_at_async(
        &self,
        path: &Path,
        patch: String,
        payload: V,
        created_at_unix: u64,
    ) -> (Result<(), String>, Option<(String, V)>) {
        let slot = Arc::new(Mutex::new(Some((patch, payload))));
        let slot_for_task = Arc::clone(&slot);
        let res = atomic_write_with_producer_async(path, move || {
            let guard = slot_for_task
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            let Some((ref patch_ref, ref payload_ref)) = *guard else {
                return Err("Missing payload for disk cache write".to_string());
            };
            encode_lz4_envelope_at(patch_ref, payload_ref, created_at_unix)
        })
        .await;
        let returned = slot
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .take();
        (res, returned)
    }
}
