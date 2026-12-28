use std::future::Future;
use std::hash::Hash;
use std::path::Path;
use std::time::{Duration, Instant};

use serde::Serialize;
use serde::de::DeserializeOwned;

use super::{RamCacheEntry, TieredCache};
use crate::storage::lz4_cache::CacheEnvelope;

/// Source that satisfied a [`TieredCache`] resolution pipeline lookup.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TieredResolutionSource {
    /// Satisfied immediately from L1 RAM.
    RamHit,
    /// Satisfied from a fresh L2 `.lz4` disk envelope (promoted to L1 RAM).
    DiskHit,
    /// Satisfied by running the network/compute loader (fresh data).
    Network,
    /// Satisfied by a stale/fallback value returned by the loader.
    StaleFallback,
}

impl TieredResolutionSource {
    pub const fn as_metric_str(self) -> &'static str {
        match self {
            Self::RamHit => "ram_hit",
            Self::DiskHit => "disk_hit",
            Self::Network => "network",
            Self::StaleFallback => "stale_fallback",
        }
    }
}

/// Lookup parameters for [`TieredCache::resolve_with_disk`].
#[derive(Debug, Clone)]
pub struct TieredDiskLookup<'a, K> {
    pub key: K,
    pub ram_ttl: Option<Duration>,
    pub disk_path: Option<&'a Path>,
}

/// Validated fresh L2 `.lz4` disk hit ready to be promoted into L1 RAM.
#[derive(Debug, Clone)]
pub struct DiskCacheHit<V> {
    pub payload: V,
    pub patch: String,
    pub ram_max_ttl: Option<Duration>,
    pub ram_stamp: String,
}

/// Persistence instruction returned by an async miss loader.
#[derive(Debug, Clone)]
pub struct TieredCacheWrite {
    pub patch: String,
    pub ram_max_ttl: Option<Duration>,
    pub ram_stamp: String,
    /// When `Some(created_at_unix)` and a disk path was provided, also persists to L2 `.lz4` disk.
    pub disk_created_at: Option<u64>,
}

/// Outcome returned by the async miss loader in [`TieredCache::resolve_with_disk`].
#[derive(Debug, Clone)]
pub struct TieredFetchOutcome<V> {
    pub payload: V,
    pub source: TieredResolutionSource,
    pub cache_write: Option<TieredCacheWrite>,
}

impl<V> TieredFetchOutcome<V> {
    /// Fresh network payload persisted to both L2 disk (when a path is given) and L1 RAM.
    pub fn network_persisted(
        payload: V,
        patch: impl Into<String>,
        disk_created_at: u64,
        ram_max_ttl: Option<Duration>,
    ) -> Self {
        Self {
            payload,
            source: TieredResolutionSource::Network,
            cache_write: Some(TieredCacheWrite {
                patch: patch.into(),
                ram_max_ttl,
                ram_stamp: String::new(),
                disk_created_at: Some(disk_created_at),
            }),
        }
    }

    /// Attaches an L1 RAM enrichment/rehydration stamp to the pending cache write (if any).
    pub fn with_ram_stamp(mut self, stamp: impl Into<String>) -> Self {
        if let Some(ref mut write) = self.cache_write {
            write.ram_stamp = stamp.into();
        }
        self
    }

    /// Fresh network payload returned without writing to L1 RAM or L2 disk.
    pub fn network_uncached(payload: V) -> Self {
        Self {
            payload,
            source: TieredResolutionSource::Network,
            cache_write: None,
        }
    }

    /// Stale or synthetic fallback payload returned without writing to L1 RAM or L2 disk.
    pub fn stale_fallback(payload: V) -> Self {
        Self {
            payload,
            source: TieredResolutionSource::StaleFallback,
            cache_write: None,
        }
    }

    /// Stale fallback payload cached briefly in L1 RAM only (without overwriting L2 disk).
    pub fn stale_fallback_ram_only(
        payload: V,
        patch: impl Into<String>,
        ram_max_ttl: Option<Duration>,
    ) -> Self {
        Self {
            payload,
            source: TieredResolutionSource::StaleFallback,
            cache_write: Some(TieredCacheWrite {
                patch: patch.into(),
                ram_max_ttl,
                ram_stamp: String::new(),
                disk_created_at: None,
            }),
        }
    }
}

impl<K, V> TieredCache<K, V>
where
    K: Eq + Hash + Clone,
    V: Clone,
{
    pub fn insert_ram_with_ttl_and_stamp(
        &self,
        key: K,
        patch: impl Into<String>,
        payload: V,
        max_ttl: Option<Duration>,
        stamp: impl Into<String>,
    ) {
        self.insert_ram_at_with_ttl_and_stamp(key, Instant::now(), patch, payload, max_ttl, stamp);
    }

    pub fn insert_ram_at_with_ttl_and_stamp(
        &self,
        key: K,
        cached_at: Instant,
        patch: impl Into<String>,
        payload: V,
        max_ttl: Option<Duration>,
        stamp: impl Into<String>,
    ) {
        if self.max_entries == 0 {
            return;
        }
        let Ok(mut guard) = self.ram.write() else {
            return;
        };
        let entry = RamCacheEntry {
            cached_at,
            max_ttl,
            patch: patch.into(),
            stamp: stamp.into(),
            payload,
        };
        self.insert_ram_locked(&mut guard, key, entry);
    }

    /// Executes the generic L1 RAM fast-path -> `Singleflight` -> L1 RAM double-check -> `on_miss`
    /// pipeline.
    ///
    /// `on_resolve` fires once for a fast-path RAM hit or once on the singleflight leader when
    /// `on_miss` succeeds (coalesced followers reuse the leader's result without double-counting).
    pub async fn resolve_with_ram<FRam, FMiss, Fut, FOnResolve>(
        &self,
        key: K,
        try_ram: FRam,
        on_miss: FMiss,
        on_resolve: FOnResolve,
    ) -> Result<V, String>
    where
        FRam: Fn() -> Option<V>,
        FMiss: Fn() -> Fut,
        Fut: Future<Output = Result<(V, TieredResolutionSource), String>>,
        FOnResolve: Fn(TieredResolutionSource),
    {
        if let Some(value) = try_ram() {
            on_resolve(TieredResolutionSource::RamHit);
            return Ok(value);
        }

        self.coalesce(key, || async {
            if let Some(value) = try_ram() {
                return Ok(value);
            }
            let (value, source) = on_miss().await?;
            on_resolve(source);
            Ok(value)
        })
        .await
    }
}

impl<K, V> TieredCache<K, V>
where
    K: Eq + Hash + Clone,
    V: Clone + Serialize + DeserializeOwned + Send + 'static,
{
    /// Executes the full L1 RAM -> `Singleflight` -> L1 RAM double-check -> async L2 `.lz4` disk ->
    /// async miss loader -> L2/L1 persistence pipeline.
    ///
    /// On an L2 disk miss or stale envelope, the loaded `Option<CacheEnvelope<V>>` is forwarded to
    /// `fetch` so callers can inspect cached metadata or serve stale-while-error fallbacks.
    pub async fn resolve_with_disk<FRam, FDisk, FFetch, Fut, FOnResolve>(
        &self,
        lookup: TieredDiskLookup<'_, K>,
        map_ram: FRam,
        validate_disk: FDisk,
        fetch: FFetch,
        on_resolve: FOnResolve,
    ) -> Result<V, String>
    where
        FRam: Fn(RamCacheEntry<V>) -> Option<V>,
        FDisk: Fn(CacheEnvelope<V>) -> Result<DiskCacheHit<V>, CacheEnvelope<V>>,
        FFetch: Fn(Option<CacheEnvelope<V>>) -> Fut,
        Fut: Future<Output = Result<TieredFetchOutcome<V>, String>>,
        FOnResolve: Fn(TieredResolutionSource),
    {
        let TieredDiskLookup {
            key,
            ram_ttl,
            disk_path,
        } = lookup;

        self.resolve_with_ram(
            key.clone(),
            || self.get_ram(&key, ram_ttl).and_then(&map_ram),
            || async {
                let disk_env = match disk_path {
                    Some(path) => self.read_disk_async(path).await,
                    None => None,
                };

                let stale_env = match disk_env {
                    Some(env) => match validate_disk(env) {
                        Ok(hit) => {
                            if self.max_entries() > 0 {
                                self.insert_ram_with_ttl_and_stamp(
                                    key.clone(),
                                    hit.patch,
                                    hit.payload.clone(),
                                    hit.ram_max_ttl,
                                    hit.ram_stamp,
                                );
                            }
                            return Ok((hit.payload, TieredResolutionSource::DiskHit));
                        }
                        Err(stale) => Some(stale),
                    },
                    None => None,
                };

                let outcome = fetch(stale_env).await?;
                if let Some(write) = outcome.cache_write {
                    let has_ram = self.max_entries() > 0;
                    if let (Some(path), Some(created_at)) = (disk_path, write.disk_created_at) {
                        if has_ram {
                            let (_res, returned) = self
                                .write_disk_returning_at_async(
                                    path,
                                    write.patch,
                                    outcome.payload.clone(),
                                    created_at,
                                )
                                .await;
                            if let Some((patch, payload)) = returned {
                                self.insert_ram_with_ttl_and_stamp(
                                    key.clone(),
                                    patch,
                                    payload,
                                    write.ram_max_ttl,
                                    write.ram_stamp,
                                );
                            }
                        } else {
                            let _ = self
                                .write_disk_at_async(
                                    path,
                                    &write.patch,
                                    &outcome.payload,
                                    created_at,
                                )
                                .await;
                        }
                    } else if has_ram {
                        self.insert_ram_with_ttl_and_stamp(
                            key.clone(),
                            write.patch,
                            outcome.payload.clone(),
                            write.ram_max_ttl,
                            write.ram_stamp,
                        );
                    }
                }

                Ok((outcome.payload, outcome.source))
            },
            on_resolve,
        )
        .await
    }
}

#[cfg(test)]
#[path = "pipeline_tests.rs"]
mod tests;
