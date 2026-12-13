use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{OnceLock, RwLock};

use crate::models::{AppLocale, CachedProfileResult, DataDragonCache, PlayerProfile};
use crate::storage::{PROFILE_CACHE_TTL_SECS, PROFILE_SWR_SECS, is_envelope_fresh};

/// Maximum number of `PlayerProfile` snapshots kept simultaneously in L1 RAM.
pub const MAX_PROFILE_RAM_ENTRIES: usize = 8;

#[derive(Debug, Clone)]
pub(super) struct ProfileRamEntry {
    pub profile: PlayerProfile,
    pub created_at_unix: u64,
    pub locale: AppLocale,
    pub ddragon_version: String,
}

struct StoredProfileRamEntry {
    entry: ProfileRamEntry,
    last_access_seq: AtomicU64,
}

/// Bounded LRU L1 RAM cache for `PlayerProfile` snapshots keyed by `summoner_id`.
///
/// Tracks `created_at_unix` so 48h TTL expiration and 5m SWR staleness are always
/// evaluated dynamically against current wall-clock time.
pub(super) struct ProfileRamCache {
    entries: RwLock<HashMap<u64, StoredProfileRamEntry>>,
    max_entries: usize,
    access_clock: AtomicU64,
}

impl Default for ProfileRamCache {
    fn default() -> Self {
        Self::new()
    }
}

impl ProfileRamCache {
    pub(super) fn new() -> Self {
        Self::with_max_entries(MAX_PROFILE_RAM_ENTRIES)
    }

    pub(super) fn with_max_entries(max_entries: usize) -> Self {
        Self {
            entries: RwLock::new(HashMap::new()),
            max_entries,
            access_clock: AtomicU64::new(1),
        }
    }

    fn next_access_seq(&self) -> u64 {
        self.access_clock.fetch_add(1, Ordering::Relaxed)
    }

    fn prune_expired_in_map(map: &mut HashMap<u64, StoredProfileRamEntry>, now_unix: u64) {
        map.retain(|_, stored| {
            is_envelope_fresh(
                stored.entry.created_at_unix,
                PROFILE_CACHE_TTL_SECS,
                now_unix,
            )
        });
    }

    pub(super) fn get_raw(&self, summoner_id: u64, now_unix: u64) -> Option<ProfileRamEntry> {
        if summoner_id == 0 {
            return None;
        }

        let expired_seq = {
            let guard = self.entries.read().ok()?;
            let stored = guard.get(&summoner_id)?;
            if !is_envelope_fresh(
                stored.entry.created_at_unix,
                PROFILE_CACHE_TTL_SECS,
                now_unix,
            ) {
                Some(stored.last_access_seq.load(Ordering::Relaxed))
            } else {
                stored
                    .last_access_seq
                    .store(self.next_access_seq(), Ordering::Relaxed);
                return Some(stored.entry.clone());
            }
        };

        if let Some(observed_seq) = expired_seq
            && let Ok(mut guard) = self.entries.write()
        {
            let still_expired = guard.get(&summoner_id).is_some_and(|stored| {
                stored.last_access_seq.load(Ordering::Relaxed) == observed_seq
                    && !is_envelope_fresh(
                        stored.entry.created_at_unix,
                        PROFILE_CACHE_TTL_SECS,
                        now_unix,
                    )
            });
            if still_expired {
                guard.remove(&summoner_id);
            }
        }
        None
    }

    pub(super) fn insert(
        &self,
        profile: PlayerProfile,
        created_at_unix: u64,
        locale: AppLocale,
        ddragon_version: &str,
        now_unix: u64,
    ) {
        let summoner_id = profile.summoner.summoner_id;
        if self.max_entries == 0
            || summoner_id == 0
            || !is_envelope_fresh(created_at_unix, PROFILE_CACHE_TTL_SECS, now_unix)
        {
            return;
        }
        let Ok(mut guard) = self.entries.write() else {
            return;
        };

        Self::prune_expired_in_map(&mut guard, now_unix);

        if !guard.contains_key(&summoner_id) {
            while guard.len() >= self.max_entries {
                let Some(lru_key) = guard
                    .iter()
                    .min_by_key(|(_, stored)| stored.last_access_seq.load(Ordering::Relaxed))
                    .map(|(k, _)| *k)
                else {
                    break;
                };
                guard.remove(&lru_key);
            }
        }

        let seq = self.next_access_seq();
        guard.insert(
            summoner_id,
            StoredProfileRamEntry {
                entry: ProfileRamEntry {
                    profile,
                    created_at_unix,
                    locale,
                    ddragon_version: ddragon_version.to_string(),
                },
                last_access_seq: AtomicU64::new(seq),
            },
        );
    }

    pub(super) fn trim(&self) -> usize {
        if let Ok(mut guard) = self.entries.write() {
            let evicted = guard.len();
            guard.clear();
            guard.shrink_to_fit();
            return evicted;
        }
        0
    }

    #[cfg(test)]
    pub(super) fn len(&self) -> usize {
        self.entries.read().map(|g| g.len()).unwrap_or(0)
    }
}

static PROFILE_RAM_CACHE: OnceLock<ProfileRamCache> = OnceLock::new();

pub(super) fn global_profile_ram_cache() -> &'static ProfileRamCache {
    PROFILE_RAM_CACHE.get_or_init(ProfileRamCache::new)
}

pub(super) fn to_cached_profile_result(
    profile: PlayerProfile,
    created_at_unix: u64,
    now_unix: u64,
) -> CachedProfileResult {
    let is_stale = !is_envelope_fresh(created_at_unix, PROFILE_SWR_SECS, now_unix);
    CachedProfileResult {
        profile,
        created_at_unix,
        is_stale,
    }
}

pub(super) fn entry_needs_relocalization(
    entry: &ProfileRamEntry,
    locale: AppLocale,
    ddragon: Option<&DataDragonCache>,
    cached_skin_name: Option<&str>,
) -> bool {
    if entry.locale != locale {
        return true;
    }
    if let Some(dd) = ddragon
        && !dd.version.is_empty()
        && entry.ddragon_version != dd.version
    {
        return true;
    }
    if entry.profile.background_skin_id > 0
        && let Some(skin_name) = cached_skin_name
        && entry.profile.background_skin_name != skin_name
    {
        return true;
    }
    false
}
