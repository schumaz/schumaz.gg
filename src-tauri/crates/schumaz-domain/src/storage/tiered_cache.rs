use std::collections::HashMap;
use std::future::Future;
use std::hash::Hash;
use std::path::Path;
use std::sync::RwLock;
use std::time::{Duration, Instant};

use serde::Serialize;
use serde::de::DeserializeOwned;

use super::lz4_cache::{
    CacheEnvelope, encode_lz4_envelope_at, read_lz4_envelope, write_lz4_envelope,
    write_lz4_envelope_at,
};
use super::paths::{atomic_write_with_producer_async, now_unix_secs};
use super::singleflight::Singleflight;

#[derive(Debug, Clone)]
pub struct RamCacheEntry<V> {
    pub cached_at: Instant,
    pub max_ttl: Option<Duration>,
    pub patch: String,
    pub payload: V,
}

/// Generic L1 RAM + L2 `.lz4` disk tiered cache with built-in `Singleflight` request coalescing.
pub struct TieredCache<K, V> {
    ram: RwLock<HashMap<K, RamCacheEntry<V>>>,
    flight: Singleflight<K, Result<V, String>>,
}

impl<K, V> Default for TieredCache<K, V> {
    fn default() -> Self {
        Self::new()
    }
}

impl<K, V> TieredCache<K, V> {
    pub fn new() -> Self {
        Self {
            ram: RwLock::new(HashMap::new()),
            flight: Singleflight::new(),
        }
    }
}

impl<K, V> TieredCache<K, V>
where
    K: Eq + Hash + Clone,
    V: Clone,
{
    /// Reads a fresh L1 RAM entry (`ttl == None` means no time-based expiry).
    pub fn get_ram(&self, key: &K, ttl: Option<Duration>) -> Option<RamCacheEntry<V>> {
        self.get_ram_with(key, ttl, |entry| Some(entry.clone()))
    }

    /// Inspects a fresh L1 RAM entry under the read lock without cloning `V` unnecessarily.
    pub fn get_ram_with<F, R>(&self, key: &K, ttl: Option<Duration>, f: F) -> Option<R>
    where
        F: FnOnce(&RamCacheEntry<V>) -> Option<R>,
    {
        let guard = self.ram.read().ok()?;
        let entry = guard.get(key)?;
        let effective_ttl = match (ttl, entry.max_ttl) {
            (Some(a), Some(b)) => Some(a.min(b)),
            (Some(a), None) => Some(a),
            (None, Some(b)) => Some(b),
            (None, None) => None,
        };
        if let Some(limit) = effective_ttl
            && entry.cached_at.elapsed() >= limit
        {
            return None;
        }
        f(entry)
    }

    pub fn insert_ram(&self, key: K, patch: impl Into<String>, payload: V) {
        self.insert_ram_at_with_ttl(key, Instant::now(), patch, payload, None);
    }

    pub fn insert_ram_with_ttl(
        &self,
        key: K,
        patch: impl Into<String>,
        payload: V,
        max_ttl: Option<Duration>,
    ) {
        self.insert_ram_at_with_ttl(key, Instant::now(), patch, payload, max_ttl);
    }

    pub fn insert_ram_at(
        &self,
        key: K,
        cached_at: Instant,
        patch: impl Into<String>,
        payload: V,
    ) {
        self.insert_ram_at_with_ttl(key, cached_at, patch, payload, None);
    }

    pub fn insert_ram_at_with_ttl(
        &self,
        key: K,
        cached_at: Instant,
        patch: impl Into<String>,
        payload: V,
        max_ttl: Option<Duration>,
    ) {
        if let Ok(mut guard) = self.ram.write() {
            guard.insert(
                key,
                RamCacheEntry {
                    cached_at,
                    max_ttl,
                    patch: patch.into(),
                    payload,
                },
            );
        }
    }

    pub fn remove_ram(&self, key: &K) {
        if let Ok(mut guard) = self.ram.write() {
            guard.remove(key);
        }
    }

    /// Evicts all L1 RAM entries, shrinks the backing map capacity, and returns the evicted count.
    pub fn trim_ram(&self) -> usize {
        if let Ok(mut guard) = self.ram.write() {
            let evicted = guard.len();
            guard.clear();
            guard.shrink_to_fit();
            return evicted;
        }
        0
    }

    pub fn clear_ram(&self) {
        let _ = self.trim_ram();
    }

    pub fn ram_len(&self) -> usize {
        self.ram.read().map(|guard| guard.len()).unwrap_or(0)
    }

    pub async fn coalesce<F, Fut>(&self, key: K, work: F) -> Result<V, String>
    where
        F: FnMut() -> Fut,
        Fut: Future<Output = Result<V, String>>,
    {
        self.flight.run(key, work).await
    }
}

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
}

#[cfg(test)]
#[path = "tiered_cache_tests.rs"]
mod tests;
