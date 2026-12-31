use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, OnceLock, RwLock};

use crate::models::{AppLocale, MatchScoreboardDetail};

/// Maximum number of immutable `MatchScoreboardDetail` entries kept in L1 RAM.
pub const MAX_SCOREBOARD_RAM_ENTRIES: usize = 16;

struct StoredScoreboardRamEntry {
    detail: Arc<MatchScoreboardDetail>,
    last_access_seq: AtomicU64,
}

/// Bounded LRU L1 RAM cache for completed match scoreboards keyed by `(game_id, locale)`.
pub(in crate::profile_provider) struct ScoreboardRamCache {
    entries: RwLock<HashMap<(u64, AppLocale), StoredScoreboardRamEntry>>,
    max_entries: usize,
    access_clock: AtomicU64,
}

impl Default for ScoreboardRamCache {
    fn default() -> Self {
        Self::new()
    }
}

impl ScoreboardRamCache {
    pub(in crate::profile_provider) fn new() -> Self {
        Self::with_max_entries(MAX_SCOREBOARD_RAM_ENTRIES)
    }

    pub(in crate::profile_provider) fn with_max_entries(max_entries: usize) -> Self {
        Self {
            entries: RwLock::new(HashMap::new()),
            max_entries,
            access_clock: AtomicU64::new(1),
        }
    }

    fn next_access_seq(&self) -> u64 {
        self.access_clock.fetch_add(1, Ordering::Relaxed)
    }

    pub(in crate::profile_provider) fn get(
        &self,
        game_id: u64,
        locale: AppLocale,
    ) -> Option<Arc<MatchScoreboardDetail>> {
        if game_id == 0 || self.max_entries == 0 {
            return None;
        }
        let guard = self.entries.read().ok()?;
        let stored = guard.get(&(game_id, locale))?;
        stored
            .last_access_seq
            .store(self.next_access_seq(), Ordering::Relaxed);
        Some(Arc::clone(&stored.detail))
    }

    pub(in crate::profile_provider) fn insert(
        &self,
        game_id: u64,
        locale: AppLocale,
        detail: Arc<MatchScoreboardDetail>,
    ) {
        if game_id == 0 || self.max_entries == 0 {
            return;
        }
        let Ok(mut guard) = self.entries.write() else {
            return;
        };

        let key = (game_id, locale);
        if !guard.contains_key(&key) {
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
            key,
            StoredScoreboardRamEntry {
                detail,
                last_access_seq: AtomicU64::new(seq),
            },
        );
    }

    pub(in crate::profile_provider) fn trim(&self) -> usize {
        if let Ok(mut guard) = self.entries.write() {
            let evicted = guard.len();
            guard.clear();
            guard.shrink_to_fit();
            return evicted;
        }
        0
    }

    #[cfg(test)]
    pub(in crate::profile_provider) fn len(&self) -> usize {
        self.entries.read().map(|g| g.len()).unwrap_or(0)
    }
}

static SCOREBOARD_RAM_CACHE: OnceLock<ScoreboardRamCache> = OnceLock::new();

pub(in crate::profile_provider) fn global_scoreboard_ram_cache() -> &'static ScoreboardRamCache {
    SCOREBOARD_RAM_CACHE.get_or_init(ScoreboardRamCache::new)
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;

    use super::*;
    use crate::profile_provider::cache::{
        clear_profile_ram_caches, lookup_cached_scoreboard_ram, store_scoreboard_in_ram,
        trim_profile_ram_caches,
    };

    fn make_detail(game_id: u64, mode_label: &str) -> MatchScoreboardDetail {
        MatchScoreboardDetail {
            game_id,
            queue_id: 420,
            map_id: 11,
            game_mode_key: "ranked_solo".to_string(),
            game_mode_label: mode_label.to_string(),
            game_duration_secs: 1800,
            game_creation_ms: 1_700_000_000_000,
            is_arena: false,
            remake: false,
            max_damage_dealt_to_champions: 25000,
            teams: Vec::new(),
            arena_teams: Vec::new(),
            item_metadata: HashMap::new(),
            rune_metadata: HashMap::new(),
            spell_metadata: HashMap::new(),
            augment_metadata: HashMap::new(),
        }
    }

    #[test]
    fn test_scoreboard_ram_cache_enforces_lru_capacity_locale_keying_and_trim() {
        assert_eq!(MAX_SCOREBOARD_RAM_ENTRIES, 16);
        let cache = ScoreboardRamCache::with_max_entries(2);

        // game_id == 0 is ignored
        cache.insert(0, AppLocale::PtBr, Arc::new(make_detail(0, "Solo/Duo")));
        assert_eq!(cache.len(), 0);
        assert!(cache.get(0, AppLocale::PtBr).is_none());

        let pt_detail = Arc::new(make_detail(101, "Ranqueada Solo/Duo"));
        let en_detail = Arc::new(make_detail(101, "Ranked Solo/Duo"));
        cache.insert(101, AppLocale::PtBr, Arc::clone(&pt_detail));
        cache.insert(101, AppLocale::EnUs, Arc::clone(&en_detail));
        assert_eq!(cache.len(), 2);

        // Touch (101, PtBr) so (101, EnUs) becomes least recently used, and verify Arc sharing
        let hit = cache.get(101, AppLocale::PtBr).expect("pt_BR hit expected");
        assert!(Arc::ptr_eq(&hit, &pt_detail));

        // Inserting a 3rd entry evicts LRU (101, EnUs)
        cache.insert(102, AppLocale::PtBr, Arc::new(make_detail(102, "ARAM")));
        assert_eq!(cache.len(), 2);
        assert!(cache.get(101, AppLocale::PtBr).is_some());
        assert!(cache.get(101, AppLocale::EnUs).is_none());
        assert!(cache.get(102, AppLocale::PtBr).is_some());

        assert_eq!(cache.trim(), 2);
        assert_eq!(cache.len(), 0);
    }

    #[test]
    fn test_scoreboard_global_cache_clears_on_trim_and_clear_profile_ram_caches() {
        let _skin_guard = crate::profile_provider::skins::TEST_SKIN_CACHE_LOCK.blocking_lock();
        let game_id = 987_654_321;
        store_scoreboard_in_ram(game_id, AppLocale::EnUs, make_detail(game_id, "Solo/Duo"));
        assert!(lookup_cached_scoreboard_ram(game_id, AppLocale::EnUs).is_some());

        assert!(trim_profile_ram_caches() >= 1);
        assert!(lookup_cached_scoreboard_ram(game_id, AppLocale::EnUs).is_none());

        store_scoreboard_in_ram(game_id, AppLocale::PtBr, make_detail(game_id, "Solo/Duo"));
        assert!(lookup_cached_scoreboard_ram(game_id, AppLocale::PtBr).is_some());

        clear_profile_ram_caches();
        assert!(lookup_cached_scoreboard_ram(game_id, AppLocale::PtBr).is_none());
    }
}
