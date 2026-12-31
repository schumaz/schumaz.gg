use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, OnceLock, RwLock};

use crate::models::{AppLocale, CachedProfileResult, DataDragonCache, PlayerProfile};
use crate::storage::{PROFILE_CACHE_TTL_SECS, PROFILE_SWR_SECS, is_envelope_fresh};

use super::super::skins::lookup_cached_skin_name;

/// Maximum number of `PlayerProfile` snapshots kept simultaneously in L1 RAM.
pub const MAX_PROFILE_RAM_ENTRIES: usize = 8;

/// Outcome of a pure-RAM fresh-profile probe used by the live profile loader.
pub(in crate::profile_provider) enum FreshProfileRamLookup {
    /// Entry in RAM is fresh (`!is_stale`) and localized for the requested locale/version/skin.
    Fresh(Arc<PlayerProfile>),
    /// Entry in RAM is within the 48h TTL but already stale (`>= PROFILE_SWR_SECS`).
    Stale,
    /// Entry is absent/expired in RAM, or is fresh but needs disk-backed relocalization.
    Miss,
}

#[derive(Debug, Clone)]
pub(super) struct ProfileRamEntry {
    pub profile: Arc<PlayerProfile>,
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

    /// Looks up a non-expired entry under a read lock and evaluates `predicate(entry, is_stale)`
    /// before cloning the entry (`Arc::clone`) or updating its LRU access timestamp.
    pub(super) fn get_if<F>(
        &self,
        summoner_id: u64,
        now_unix: u64,
        predicate: F,
    ) -> Option<ProfileRamEntry>
    where
        F: FnOnce(&ProfileRamEntry, bool) -> bool,
    {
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
                let is_stale = !is_envelope_fresh(
                    stored.entry.created_at_unix,
                    PROFILE_SWR_SECS,
                    now_unix,
                );
                if !predicate(&stored.entry, is_stale) {
                    return None;
                }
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

    pub(super) fn get_raw(&self, summoner_id: u64, now_unix: u64) -> Option<ProfileRamEntry> {
        self.get_if(summoner_id, now_unix, |_, _| true)
    }

    pub(super) fn insert(
        &self,
        profile: Arc<PlayerProfile>,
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

pub(super) fn entry_is_localized_for(
    entry: &ProfileRamEntry,
    locale: AppLocale,
    ddragon: Option<&DataDragonCache>,
) -> bool {
    if entry.ddragon_version.is_empty() && ddragon.is_none() {
        return false;
    }
    if entry.locale != locale {
        return false;
    }
    if let Some(dd) = ddragon
        && !dd.version.is_empty()
        && entry.ddragon_version != dd.version
    {
        return false;
    }
    if entry.profile.background_skin_id > 0
        && let Some(skin_name) = lookup_cached_skin_name(locale, entry.profile.background_skin_id)
        && entry.profile.background_skin_name != skin_name
    {
        return false;
    }
    true
}

pub(super) fn lookup_profile_ram_only(
    ram_cache: &ProfileRamCache,
    summoner_id: u64,
    locale: AppLocale,
    now_unix: u64,
    dd_ram: Option<&DataDragonCache>,
) -> Option<CachedProfileResult> {
    let entry = ram_cache.get_if(summoner_id, now_unix, |entry, _is_stale| {
        entry_is_localized_for(entry, locale, dd_ram)
    })?;
    Some(to_cached_profile_result(
        (*entry.profile).clone(),
        entry.created_at_unix,
        now_unix,
    ))
}

pub(super) fn lookup_fresh_profile_ram_only(
    ram_cache: &ProfileRamCache,
    summoner_id: u64,
    locale: AppLocale,
    now_unix: u64,
    dd_ram: Option<&DataDragonCache>,
) -> FreshProfileRamLookup {
    let mut saw_stale = false;
    let entry = ram_cache.get_if(summoner_id, now_unix, |entry, is_stale| {
        if is_stale {
            saw_stale = true;
            return false;
        }
        entry_is_localized_for(entry, locale, dd_ram)
    });
    match entry {
        Some(entry) => FreshProfileRamLookup::Fresh(entry.profile),
        None if saw_stale => FreshProfileRamLookup::Stale,
        None => FreshProfileRamLookup::Miss,
    }
}
