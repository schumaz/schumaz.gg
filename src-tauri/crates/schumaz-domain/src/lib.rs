pub use schumaz_models as models;

pub mod build_provider;
pub mod draft_session;
pub mod lcu_injector;
pub mod lcu_parsers;
pub mod logging;
pub mod profile_provider;
pub mod storage;
pub mod updater;

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct IdleMemoryTrimStats {
    pub build_entries: usize,
    pub profile_entries: usize,
    pub ddragon_locales: usize,
    pub cooldown_entries: usize,
}

impl IdleMemoryTrimStats {
    pub const fn total_evicted(self) -> usize {
        self.build_entries + self.profile_entries + self.ddragon_locales + self.cooldown_entries
    }
}

/// Evicts non-essential L1 RAM caches (tier lists, builds, augments, positions, inactive
/// DataDragon locales, expired analytics cooldowns, cached player profiles, and profile skin names)
/// while keeping `.lz4` disk caches, active-locale DataDragon metadata, and lightweight version lists intact.
pub fn trim_idle_memory_caches() -> IdleMemoryTrimStats {
    let build_entries = build_provider::build_provider_caches().trim_idle_ram();
    let ddragon_locales =
        build_provider::ddragon::trim_inactive_ddragon_locales(lcu_injector::get_active_locale());
    let cooldown_entries = build_provider::analytics::cooldown::prune_expired_cooldowns();
    let profile_entries = profile_provider::trim_profile_ram_caches();
    IdleMemoryTrimStats {
        build_entries,
        profile_entries,
        ddragon_locales,
        cooldown_entries,
    }
}

/// Trims idle L1 RAM caches and records a diagnostic log event tagged with `reason`.
pub fn trim_idle_memory_caches_for(reason: &str) -> IdleMemoryTrimStats {
    let stats = trim_idle_memory_caches();
    logging::log_info(
        "app.memory",
        format!(
            "event=trim_idle_memory_caches reason={reason} build_entries={} profile_entries={} ddragon_locales={} cooldown_entries={}",
            stats.build_entries,
            stats.profile_entries,
            stats.ddragon_locales,
            stats.cooldown_entries
        ),
    );
    stats
}

#[cfg(test)]
ctor::declarative::ctor! {
    #[ctor(unsafe)]
    fn init_test_rustls_provider() {
        // Intentional: keep lean `ring` TLS stack without reintroducing `aws-lc-rs`.
        #[allow(deprecated)]
        let _ = rustls::crypto::ring::default_provider().install_default();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::build_provider::{BuildProviderCaches, build_provider_caches, get_ddragon_cache_store};
    use crate::models::{
        AppLocale, AramChampionRank, ArenaTierListResponse, ChampionBuild, DataDragonCache,
        RankedTierListResponse,
    };
    use std::collections::HashMap;
    use std::sync::Arc;

    fn sample_ranked_tiers() -> RankedTierListResponse {
        RankedTierListResponse {
            region: "global".to_string(),
            tier: "emerald_plus".to_string(),
            active_patch: "16.24".to_string(),
            available_patches: vec!["16.24".to_string()],
            patch_fallback_applied: false,
            patch_protection_remaining_hours: None,
            champions: Vec::new(),
        }
    }

    fn sample_arena_tiers() -> ArenaTierListResponse {
        ArenaTierListResponse {
            active_patch: "16.24".to_string(),
            available_patches: vec!["16.24".to_string()],
            patch_fallback_applied: false,
            patch_protection_remaining_hours: None,
            champions: Vec::new(),
        }
    }

    #[test]
    fn test_build_provider_caches_trim_idle_ram_evicts_heavy_caches_and_preserves_versions() {
        let caches = BuildProviderCaches::default();
        caches
            .builds
            .insert_ram("b1".to_string(), "16.24", ChampionBuild::default());
        caches
            .ranked_tiers
            .insert_ram("r1".to_string(), "16.24", sample_ranked_tiers());
        caches
            .arena_tiers
            .insert_ram("at1".to_string(), "16.24", sample_arena_tiers());
        caches
            .arena_builds
            .insert_ram("ab1".to_string(), "16.24", ChampionBuild::default());
        caches
            .aram_tiers
            .insert_ram("ar1".to_string(), "16.24", Vec::<AramChampionRank>::new());
        caches.aram_augments.insert_ram(
            "aa1".to_string(),
            "16.24",
            build_provider::cache::CachedAramAugments::unhydrated(Vec::new()),
        );
        caches
            .positions
            .insert_ram("p1".to_string(), "16.24", Arc::new(HashMap::new()));
        caches
            .opgg_versions
            .insert_ram("ov1".to_string(), "16.24", vec!["16.24".to_string()]);
        caches
            .arena_versions
            .insert_ram("av1".to_string(), "16.24", vec!["16.24".to_string()]);

        let evicted = caches.trim_idle_ram();
        assert_eq!(evicted, 7);
        assert_eq!(caches.builds.ram_len(), 0);
        assert_eq!(caches.ranked_tiers.ram_len(), 0);
        assert_eq!(caches.arena_tiers.ram_len(), 0);
        assert_eq!(caches.arena_builds.ram_len(), 0);
        assert_eq!(caches.aram_tiers.ram_len(), 0);
        assert_eq!(caches.aram_augments.ram_len(), 0);
        assert_eq!(caches.positions.ram_len(), 0);
        assert_eq!(caches.opgg_versions.ram_len(), 1);
        assert_eq!(caches.arena_versions.ram_len(), 1);
    }

    #[test]
    fn test_trim_idle_memory_caches_evicts_builds_and_profile_skins_and_keeps_ddragon() {
        let _skin_guard = profile_provider::skins::TEST_SKIN_CACHE_LOCK.blocking_lock();
        let _dd_guard = build_provider::items::TEST_CLASSIFICATION_MUTEX
            .lock()
            .unwrap();
        let _prefs_guard = lcu_injector::preferences::PREFS_TEST_LOCK.lock().unwrap();
        let prev_locale = lcu_injector::get_active_locale();
        lcu_injector::set_active_locale(AppLocale::PtBr);

        let dir = std::env::temp_dir().join(format!(
            "schumazgg_trim_idle_mem_test_{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();

        let caches = build_provider_caches();
        let build_key = "__trim_idle_test_build__".to_string();
        let tier_key = "__trim_idle_test_tier__".to_string();
        let aug_key = "__trim_idle_test_aug__".to_string();
        let ver_key = "__trim_idle_test_ver__".to_string();

        caches
            .builds
            .insert_ram(build_key.clone(), "16.24", ChampionBuild::default());
        caches
            .ranked_tiers
            .insert_ram(tier_key.clone(), "16.24", sample_ranked_tiers());
        caches.aram_augments.insert_ram(
            aug_key.clone(),
            "16.24",
            build_provider::cache::CachedAramAugments::unhydrated(Vec::new()),
        );
        caches
            .opgg_versions
            .insert_ram(ver_key.clone(), "16.24", vec!["16.24".to_string()]);

        let (dd_active_inserted, dd_inactive_inserted) =
            if let Ok(mut dd_guard) = get_ddragon_cache_store().write() {
                let active_ins =
                    if let std::collections::hash_map::Entry::Vacant(slot) =
                        dd_guard.entry(AppLocale::PtBr)
                    {
                        slot.insert(Arc::new(DataDragonCache {
                            version: "16.24.1".to_string(),
                            ..Default::default()
                        }));
                        true
                    } else {
                        false
                    };
                let inactive_ins =
                    if let std::collections::hash_map::Entry::Vacant(slot) =
                        dd_guard.entry(AppLocale::EnUs)
                    {
                        slot.insert(Arc::new(DataDragonCache {
                            version: "16.24.1".to_string(),
                            ..Default::default()
                        }));
                        true
                    } else {
                        false
                    };
                (active_ins, inactive_ins)
            } else {
                (false, false)
            };

        let cooldown_store = build_provider::analytics::cooldown::global_cooldown_store();
        let now = std::time::Instant::now();
        let expired_key = "__trim_idle_test_expired_cd__";
        let active_key = "__trim_idle_test_active_cd__";
        let expired_inserted = if let Some(past) = now.checked_sub(
            build_provider::analytics::cooldown::FAILURE_COOLDOWN_TTL
                + std::time::Duration::from_secs(1),
        ) {
            cooldown_store.record_failure_at(expired_key, "http_503", past);
            true
        } else {
            false
        };
        cooldown_store.record_failure_at(active_key, "http_429", now);

        let mut skins = HashMap::new();
        skins.insert(999_001, "Trim Test Skin".to_string());
        let skin_path = profile_provider::skins_file_path(&dir, AppLocale::PtBr);
        storage::write_lz4_envelope(&skin_path, "16.24.1", &skins).unwrap();
        profile_provider::clear_profile_ram_caches();
        profile_provider::ensure_skins_hydrated_from_dir(&dir, AppLocale::PtBr);
        assert_eq!(
            profile_provider::lookup_cached_skin_name(AppLocale::PtBr, 999_001).as_deref(),
            Some("Trim Test Skin")
        );
        let test_profile = models::PlayerProfile {
            summoner: models::SummonerInfo {
                summoner_id: 888_001,
                ..Default::default()
            },
            profile_icon_url: String::new(),
            background_skin_id: 0,
            background_skin_name: String::new(),
            background_splash_url: String::new(),
            background_splash_fallback_url: String::new(),
            ranked_stats: Vec::new(),
            top_masteries: Vec::new(),
            all_masteries: Vec::new(),
            recent_matches: Vec::new(),
            history_next_beg_index: 0,
            history_has_more: false,
            item_metadata: HashMap::new(),
            rune_metadata: HashMap::new(),
            spell_metadata: HashMap::new(),
            augment_metadata: HashMap::new(),
            challenges: None,
        };
        let active_dd_version = get_ddragon_cache_store()
            .read()
            .ok()
            .and_then(|g| g.get(&AppLocale::PtBr).map(|d| d.version.clone()))
            .filter(|v| !v.is_empty())
            .unwrap_or_else(|| "16.24.1".to_string());
        profile_provider::store_profile_in_ram(
            test_profile,
            storage::now_unix_secs(),
            AppLocale::PtBr,
            &active_dd_version,
        );
        assert!(profile_provider::lookup_cached_profile_ram(888_001, AppLocale::PtBr).is_some());

        let stats = trim_idle_memory_caches();
        assert!(stats.build_entries >= 3);
        assert!(stats.profile_entries >= 2);
        if dd_inactive_inserted {
            assert!(stats.ddragon_locales >= 1);
        }
        if expired_inserted {
            assert!(stats.cooldown_entries >= 1);
        }
        assert_eq!(
            stats.total_evicted(),
            stats.build_entries
                + stats.profile_entries
                + stats.ddragon_locales
                + stats.cooldown_entries
        );
        assert!(caches.builds.get_ram(&build_key, None).is_none());
        assert!(caches.ranked_tiers.get_ram(&tier_key, None).is_none());
        assert!(caches.aram_augments.get_ram(&aug_key, None).is_none());
        assert!(caches.opgg_versions.get_ram(&ver_key, None).is_some());
        assert!(
            get_ddragon_cache_store()
                .read()
                .ok()
                .is_some_and(|g| {
                    g.contains_key(&AppLocale::PtBr) && !g.contains_key(&AppLocale::EnUs)
                })
        );
        assert!(!cooldown_store.contains_key(expired_key));
        assert!(cooldown_store.contains_key(active_key));
        assert_eq!(
            profile_provider::lookup_cached_skin_name(AppLocale::PtBr, 999_001),
            None
        );
        assert!(profile_provider::lookup_cached_profile_ram(888_001, AppLocale::PtBr).is_none());

        // Disk cache remains warm and rehydrates immediately on demand
        profile_provider::ensure_skins_hydrated_from_dir(&dir, AppLocale::PtBr);
        assert_eq!(
            profile_provider::lookup_cached_skin_name(AppLocale::PtBr, 999_001).as_deref(),
            Some("Trim Test Skin")
        );

        caches.opgg_versions.remove_ram(&ver_key);
        cooldown_store.clear(expired_key);
        cooldown_store.clear(active_key);
        if dd_active_inserted && let Ok(mut dd_guard) = get_ddragon_cache_store().write() {
            dd_guard.remove(&AppLocale::PtBr);
        }
        lcu_injector::set_active_locale(prev_locale);
        profile_provider::clear_profile_ram_caches();
        let _ = std::fs::remove_dir_all(&dir);
    }
}
