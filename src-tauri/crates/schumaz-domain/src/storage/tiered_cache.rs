mod disk;
mod pipeline;

pub use pipeline::*;

use std::collections::HashMap;
use std::future::Future;
use std::hash::Hash;
use std::sync::RwLock;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};

use super::singleflight::Singleflight;

/// Default upper bound on L1 RAM entries per `TieredCache` instance.
pub const DEFAULT_MAX_RAM_ENTRIES: usize = 128;

#[derive(Debug, Clone)]
pub struct RamCacheEntry<V> {
    pub cached_at: Instant,
    pub max_ttl: Option<Duration>,
    pub patch: String,
    pub stamp: String,
    pub payload: V,
}

struct StoredRamEntry<V> {
    entry: RamCacheEntry<V>,
    last_access_seq: AtomicU64,
}

fn effective_ttl(read_ttl: Option<Duration>, entry_max_ttl: Option<Duration>) -> Option<Duration> {
    match (read_ttl, entry_max_ttl) {
        (Some(a), Some(b)) => Some(a.min(b)),
        (Some(a), None) => Some(a),
        (None, Some(b)) => Some(b),
        (None, None) => None,
    }
}

fn is_expired_at(cached_at: Instant, ttl: Option<Duration>, now: Instant) -> bool {
    ttl.is_some_and(|limit| now.saturating_duration_since(cached_at) >= limit)
}

/// Generic L1 RAM + L2 `.lz4` disk tiered cache with built-in `Singleflight` request coalescing.
///
/// L1 RAM entries are bounded by `max_entries` (default [`DEFAULT_MAX_RAM_ENTRIES`]): expired
/// entries are pruned lazily on read and proactively before eviction, and least-recently-used
/// entries are evicted deterministically when capacity is reached.
pub struct TieredCache<K, V> {
    ram: RwLock<HashMap<K, StoredRamEntry<V>>>,
    max_entries: usize,
    access_clock: AtomicU64,
    flight: Singleflight<K, Result<V, String>>,
}

impl<K, V> Default for TieredCache<K, V> {
    fn default() -> Self {
        Self::new()
    }
}

impl<K, V> TieredCache<K, V> {
    pub fn new() -> Self {
        Self::with_max_entries(DEFAULT_MAX_RAM_ENTRIES)
    }

    pub fn with_max_entries(max_entries: usize) -> Self {
        Self {
            ram: RwLock::new(HashMap::new()),
            max_entries,
            access_clock: AtomicU64::new(1),
            flight: Singleflight::new(),
        }
    }

    pub fn max_entries(&self) -> usize {
        self.max_entries
    }

    fn next_access_seq(&self) -> u64 {
        self.access_clock.fetch_add(1, Ordering::Relaxed)
    }
}

impl<K, V> TieredCache<K, V>
where
    K: Eq + Hash + Clone,
    V: Clone,
{
    fn prune_expired_in_map(
        map: &mut HashMap<K, StoredRamEntry<V>>,
        ttl: Option<Duration>,
        now: Instant,
    ) -> usize {
        let before = map.len();
        map.retain(|_, stored| {
            let limit = effective_ttl(ttl, stored.entry.max_ttl);
            !is_expired_at(stored.entry.cached_at, limit, now)
        });
        before.saturating_sub(map.len())
    }

    /// Reads a fresh L1 RAM entry (`ttl == None` means no time-based expiry).
    pub fn get_ram(&self, key: &K, ttl: Option<Duration>) -> Option<RamCacheEntry<V>> {
        self.get_ram_with_at(key, ttl, Instant::now(), |entry| Some(entry.clone()))
    }

    /// Reads a fresh L1 RAM entry evaluated at an explicit `now` timestamp.
    pub fn get_ram_at(
        &self,
        key: &K,
        ttl: Option<Duration>,
        now: Instant,
    ) -> Option<RamCacheEntry<V>> {
        self.get_ram_with_at(key, ttl, now, |entry| Some(entry.clone()))
    }

    /// Inspects a fresh L1 RAM entry under the read lock without cloning `V` unnecessarily.
    pub fn get_ram_with<F: FnOnce(&RamCacheEntry<V>) -> Option<R>, R>(&self, key: &K, ttl: Option<Duration>, f: F) -> Option<R> {
        self.get_ram_with_at(key, ttl, Instant::now(), f)
    }

    /// Inspects the most recently accessed non-expired L1 RAM entry matching `key_pred` without cloning `V`.
    pub fn get_freshest_ram_matching_with<P: Fn(&K) -> bool, F: FnOnce(&RamCacheEntry<V>) -> Option<R>, R>(
        &self, ttl: Option<Duration>, key_pred: P, f: F,
    ) -> Option<R> {
        let now = Instant::now();
        let guard = self.ram.read().ok()?;
        let (_, stored) = guard
            .iter()
            .filter(|(k, s)| key_pred(k) && !is_expired_at(s.entry.cached_at, effective_ttl(ttl, s.entry.max_ttl), now))
            .max_by_key(|(_, s)| s.last_access_seq.load(Ordering::Relaxed))?;
        f(&stored.entry)
    }

    /// Inspects a fresh L1 RAM entry evaluated at `now`, lazily pruning `key` if expired.
    pub fn get_ram_with_at<F, R>(
        &self,
        key: &K,
        ttl: Option<Duration>,
        now: Instant,
        f: F,
    ) -> Option<R>
    where
        F: FnOnce(&RamCacheEntry<V>) -> Option<R>,
    {
        let expired_seq = {
            let guard = self.ram.read().ok()?;
            let stored = guard.get(key)?;
            let limit = effective_ttl(ttl, stored.entry.max_ttl);
            if is_expired_at(stored.entry.cached_at, limit, now) {
                Some(stored.last_access_seq.load(Ordering::Relaxed))
            } else {
                let result = f(&stored.entry);
                if result.is_some() {
                    stored
                        .last_access_seq
                        .store(self.next_access_seq(), Ordering::Relaxed);
                }
                return result;
            }
        };

        if let Some(observed_seq) = expired_seq
            && let Ok(mut guard) = self.ram.write()
        {
            let still_expired = guard.get(key).is_some_and(|stored| {
                stored.last_access_seq.load(Ordering::Relaxed) == observed_seq
                    && is_expired_at(
                        stored.entry.cached_at,
                        effective_ttl(ttl, stored.entry.max_ttl),
                        now,
                    )
            });
            if still_expired {
                guard.remove(key);
            }
        }
        None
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

    fn insert_ram_locked(
        &self,
        guard: &mut HashMap<K, StoredRamEntry<V>>,
        key: K,
        entry: RamCacheEntry<V>,
    ) {
        let now = Instant::now().max(entry.cached_at);
        Self::prune_expired_in_map(guard, None, now);

        if !guard.contains_key(&key) {
            while guard.len() >= self.max_entries {
                let Some(lru_key) = guard
                    .iter()
                    .min_by_key(|(_, stored)| stored.last_access_seq.load(Ordering::Relaxed))
                    .map(|(k, _)| k.clone())
                else {
                    break;
                };
                guard.remove(&lru_key);
            }
        }

        let seq = self.next_access_seq();
        guard.insert(key, StoredRamEntry { entry, last_access_seq: AtomicU64::new(seq) });
    }

    pub fn insert_ram_at_with_ttl(
        &self,
        key: K,
        cached_at: Instant,
        patch: impl Into<String>,
        payload: V,
        max_ttl: Option<Duration>,
    ) {
        self.insert_ram_at_with_ttl_and_stamp(key, cached_at, patch, payload, max_ttl, String::new());
    }

    /// Promotes an entry into L1 RAM only if `key` is currently absent or expired under `read_ttl`,
    /// preventing a disk-hit promotion from clobbering a concurrent fresher network write.
    pub fn promote_ram_with_ttl(
        &self,
        key: K,
        read_ttl: Option<Duration>,
        patch: impl Into<String>,
        payload: V,
        max_ttl: Option<Duration>,
    ) -> bool {
        self.promote_ram_with_ttl_and_stamp(key, read_ttl, patch, payload, max_ttl, String::new())
    }

    /// Promotes a stamped entry into L1 RAM only if `key` is absent or expired under `read_ttl`.
    pub fn promote_ram_with_ttl_and_stamp(
        &self,
        key: K,
        read_ttl: Option<Duration>,
        patch: impl Into<String>,
        payload: V,
        max_ttl: Option<Duration>,
        stamp: impl Into<String>,
    ) -> bool {
        if self.max_entries == 0 {
            return false;
        }
        let Ok(mut guard) = self.ram.write() else {
            return false;
        };
        let now = Instant::now();
        if let Some(stored) = guard.get(&key) {
            let limit = effective_ttl(read_ttl, stored.entry.max_ttl);
            if !is_expired_at(stored.entry.cached_at, limit, now) {
                return false;
            }
        }
        let entry = RamCacheEntry {
            cached_at: now,
            max_ttl,
            patch: patch.into(),
            stamp: stamp.into(),
            payload,
        };
        self.insert_ram_locked(&mut guard, key, entry);
        true
    }

    /// Removes all L1 RAM entries expired at `Instant::now()` under `ttl` (combined with each
    /// entry's `max_ttl`), returning the number of removed entries.
    pub fn prune_expired(&self, ttl: Option<Duration>) -> usize {
        self.prune_expired_at(ttl, Instant::now())
    }

    /// Removes all L1 RAM entries expired at `now` under `ttl` (combined with each entry's
    /// `max_ttl`), returning the number of removed entries.
    pub fn prune_expired_at(&self, ttl: Option<Duration>, now: Instant) -> usize {
        let Ok(mut guard) = self.ram.write() else {
            return 0;
        };
        let removed = Self::prune_expired_in_map(&mut guard, ttl, now);
        if removed > 0 && guard.is_empty() {
            guard.shrink_to_fit();
        }
        removed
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

#[cfg(test)]
#[path = "tiered_cache_tests.rs"]
mod tests;
