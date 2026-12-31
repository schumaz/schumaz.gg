use std::collections::HashMap;
use std::sync::Arc;

use super::*;
use crate::models::{ChampionMetadata, RankedQueueStats, RecentMatchInfo, SummonerInfo};

fn make_profile(summoner_id: u64) -> PlayerProfile {
    PlayerProfile {
        summoner: SummonerInfo {
            summoner_id,
            game_name: format!("Player{summoner_id}"),
            display_name: format!("Player{summoner_id}"),
            tag_line: "BR1".to_string(),
            profile_icon_id: 1,
            summoner_level: 50,
            ..Default::default()
        },
        profile_icon_url: String::new(),
        background_skin_id: 103000,
        background_skin_name: "Ahri (Clássica)".to_string(),
        background_splash_url: String::new(),
        background_splash_fallback_url: String::new(),
        ranked_stats: vec![RankedQueueStats {
            queue_type: "RANKED_SOLO_5x5".to_string(),
            queue_label: "Solo/Duo".to_string(),
            tier: "EMERALD".to_string(),
            tier_label: "Esmeralda".to_string(),
            division: "II".to_string(),
            league_points: 40,
            wins: 12,
            losses: 8,
            ..Default::default()
        }],
        top_masteries: Vec::new(),
        all_masteries: Vec::new(),
        recent_matches: vec![RecentMatchInfo {
            game_id: 1001,
            queue_id: 420,
            game_mode_key: "ranked_solo".to_string(),
            game_mode_label: "Solo/Duo".to_string(),
            champion_id: 103,
            champion_name: "Ahri".to_string(),
            ..Default::default()
        }],
        history_next_beg_index: 10,
        history_has_more: false,
        item_metadata: HashMap::new(),
        rune_metadata: HashMap::new(),
        spell_metadata: HashMap::new(),
        augment_metadata: HashMap::new(),
        challenges: None,
    }
}

fn make_ddragon(version: &str, ahri_name: &str) -> Arc<DataDragonCache> {
    let mut champions = HashMap::new();
    champions.insert(
        103,
        ChampionMetadata {
            champion_id: 103,
            key_name: "Ahri".to_string(),
            display_name: ahri_name.to_string(),
            icon_url: format!("https://ddragon.leagueoflegends.com/cdn/{version}/img/champion/Ahri.png"),
        },
    );
    Arc::new(DataDragonCache {
        version: version.to_string(),
        champions,
        ..Default::default()
    })
}

#[test]
fn test_profile_ram_cache_hits_without_disk_relocalizes_across_locales_and_tracks_swr_ttl() {
    let _skin_guard = crate::profile_provider::skins::TEST_SKIN_CACHE_LOCK.blocking_lock();
    crate::profile_provider::skins::clear_skins_ram_cache();

    let dir = std::env::temp_dir().join(format!(
        "schumazgg_profile_ram_cache_test_{}",
        std::process::id()
    ));
    let _ = std::fs::remove_dir_all(&dir);
    let profile_dir = dir.join("profile");
    let ddragon_dir = dir.join("ddragon");
    std::fs::create_dir_all(&profile_dir).unwrap();
    std::fs::create_dir_all(&ddragon_dir).unwrap();

    let ram_cache = ProfileRamCache::new();
    let dd_v1 = make_ddragon("16.24.1", "Ahri");
    let dd_v2 = make_ddragon("16.25.1", "Ahri Nova");

    let profile = make_profile(77701);
    save_profile_to_dir(&profile_dir, &profile, "16.24.1").unwrap();
    let now = crate::storage::now_unix_secs();

    // Cold L1 miss hydrates from L2 disk and populates L1 RAM
    let first = get_or_load_profile_with_cache(
        &ram_cache,
        &profile_dir,
        &ddragon_dir,
        77701,
        AppLocale::PtBr,
        now,
        |_| Some(dd_v1.clone()),
        |_| None,
    )
    .expect("cold load should read from disk");
    assert!(!first.is_stale);
    assert_eq!(first.profile.ranked_stats[0].tier_label, "Esmeralda");
    assert_eq!(ram_cache.len(), 1);

    // Delete disk file to prove all subsequent hits/relocalizations come strictly from L1 RAM
    std::fs::remove_file(profile_cache_file_path(&profile_dir, 77701)).unwrap();

    // Pure-RAM fast lookup succeeds for matching locale/version and tracks SWR dynamically
    let fast_fresh =
        lookup_profile_ram_only(&ram_cache, 77701, AppLocale::PtBr, now + 60, Some(&dd_v1))
            .expect("warm RAM hit should succeed");
    assert!(!fast_fresh.is_stale);

    let fast_stale =
        lookup_profile_ram_only(&ram_cache, 77701, AppLocale::PtBr, now + 400, Some(&dd_v1))
            .expect("stale RAM hit within 48h TTL should succeed");
    assert!(fast_stale.is_stale);
    assert_eq!(fast_stale.created_at_unix, first.created_at_unix);

    // Locale switch misses pure-RAM fast path (needs relocalization) and relocalizes in memory
    assert!(
        lookup_profile_ram_only(&ram_cache, 77701, AppLocale::EnUs, now + 400, Some(&dd_v1))
            .is_none()
    );
    let en_cached = get_or_load_profile_with_cache(
        &ram_cache,
        &profile_dir,
        &ddragon_dir,
        77701,
        AppLocale::EnUs,
        now + 400,
        |_| Some(dd_v1.clone()),
        |_| None,
    )
    .expect("locale switch should relocalize from L1 RAM without disk file");
    assert!(en_cached.is_stale);
    assert_eq!(en_cached.created_at_unix, first.created_at_unix);
    assert_eq!(en_cached.profile.ranked_stats[0].tier_label, "Emerald");
    assert_eq!(en_cached.profile.background_skin_name, "Ahri (Classic)");

    // DataDragon version change triggers relocalization in memory
    assert!(
        lookup_profile_ram_only(&ram_cache, 77701, AppLocale::EnUs, now + 400, Some(&dd_v2))
            .is_none()
    );
    let upgraded = get_or_load_profile_with_cache(
        &ram_cache,
        &profile_dir,
        &ddragon_dir,
        77701,
        AppLocale::EnUs,
        now + 400,
        |_| Some(dd_v2.clone()),
        |_| None,
    )
    .expect("ddragon version bump should relocalize from L1 RAM");
    assert_eq!(upgraded.profile.recent_matches[0].champion_name, "Ahri Nova");

    // Expiration after 48h TTL evicts entry from L1 RAM
    assert!(
        lookup_profile_ram_only(
            &ram_cache,
            77701,
            AppLocale::EnUs,
            now + crate::storage::PROFILE_CACHE_TTL_SECS + 10,
            Some(&dd_v2),
        )
        .is_none()
    );
    assert_eq!(ram_cache.len(), 0);

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn test_profile_ram_cache_enforces_bounded_lru_capacity_and_trim() {
    let ram_cache = ProfileRamCache::with_max_entries(2);
    let now = 1_700_000_000;

    let arc1 = Arc::new(make_profile(1));
    ram_cache.insert(Arc::clone(&arc1), now, AppLocale::PtBr, "16.24.1", now);
    ram_cache.insert(Arc::new(make_profile(2)), now, AppLocale::PtBr, "16.24.1", now);
    assert_eq!(ram_cache.len(), 2);

    // Touch summoner 1 so summoner 2 becomes least recently used, and verify Arc sharing (zero deep clone)
    let hit1 = ram_cache.get_raw(1, now).expect("summoner 1 should be in RAM");
    assert!(Arc::ptr_eq(&hit1.profile, &arc1));

    // Rejected get_if predicate must not bump LRU order or clone the Arc
    let rejected = ram_cache.get_if(2, now, |entry, is_stale| {
        assert_eq!(entry.locale, AppLocale::PtBr);
        assert!(!is_stale);
        false
    });
    assert!(rejected.is_none());

    // Inserting summoner 3 must evict summoner 2 and keep summoners 1 and 3
    ram_cache.insert(Arc::new(make_profile(3)), now, AppLocale::PtBr, "16.24.1", now);
    assert_eq!(ram_cache.len(), 2);
    assert!(ram_cache.get_raw(1, now).is_some());
    assert!(ram_cache.get_raw(2, now).is_none());
    assert!(ram_cache.get_raw(3, now).is_some());

    // Trim evicts all entries and returns exact count
    assert_eq!(ram_cache.trim(), 2);
    assert_eq!(ram_cache.len(), 0);
}

#[test]
fn test_profile_ram_cache_get_if_filters_stale_locale_version_and_skin_before_cloning() {
    let _skin_guard = crate::profile_provider::skins::TEST_SKIN_CACHE_LOCK.blocking_lock();
    crate::profile_provider::skins::clear_skins_ram_cache();

    let ram_cache = ProfileRamCache::new();
    let dd_v1 = make_ddragon("16.24.1", "Ahri");
    let dd_v2 = make_ddragon("16.25.1", "Ahri Nova");
    let now = 1_700_000_000;

    let profile_arc = Arc::new(make_profile(88801));
    ram_cache.insert(Arc::clone(&profile_arc), now, AppLocale::PtBr, "16.24.1", now);

    // Fresh + matching locale/version -> Fresh hit sharing the cached Arc
    match lookup_fresh_profile_ram_only(&ram_cache, 88801, AppLocale::PtBr, now + 60, Some(&dd_v1)) {
        FreshProfileRamLookup::Fresh(p) => {
            assert!(Arc::ptr_eq(&p, &profile_arc));
            assert_eq!(p.summoner.summoner_id, 88801);
        }
        _ => panic!("expected Fresh RAM hit"),
    }

    // Stale (>= 5m) -> Stale without cloning or needing disk check (even if locale differs)
    assert!(matches!(
        lookup_fresh_profile_ram_only(
            &ram_cache,
            88801,
            AppLocale::EnUs,
            now + crate::storage::PROFILE_SWR_SECS + 10,
            Some(&dd_v1),
        ),
        FreshProfileRamLookup::Stale
    ));

    // Fresh but locale or DataDragon version mismatch -> Miss (triggers relocalization)
    assert!(matches!(
        lookup_fresh_profile_ram_only(&ram_cache, 88801, AppLocale::EnUs, now + 60, Some(&dd_v1)),
        FreshProfileRamLookup::Miss
    ));
    assert!(matches!(
        lookup_fresh_profile_ram_only(&ram_cache, 88801, AppLocale::PtBr, now + 60, Some(&dd_v2)),
        FreshProfileRamLookup::Miss
    ));

    // Fresh but cached skin name differs from entry -> Miss (triggers relocalization)
    let dir = std::env::temp_dir().join(format!(
        "schumazgg_profile_get_if_skin_{}",
        std::process::id()
    ));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let mut skins = HashMap::new();
    skins.insert(103000, "Ahri Clássica Atualizada".to_string());
    crate::storage::write_lz4_envelope(
        &crate::profile_provider::skins::skins_file_path(&dir, AppLocale::PtBr),
        "16.24.1",
        &skins,
    )
    .unwrap();
    crate::profile_provider::skins::prewarm_skins_from_dir(&dir, AppLocale::PtBr);

    assert!(matches!(
        lookup_fresh_profile_ram_only(&ram_cache, 88801, AppLocale::PtBr, now + 60, Some(&dd_v1)),
        FreshProfileRamLookup::Miss
    ));

    // Expired (> 48h TTL) -> Miss and evicted
    assert!(matches!(
        lookup_fresh_profile_ram_only(
            &ram_cache,
            88801,
            AppLocale::PtBr,
            now + crate::storage::PROFILE_CACHE_TTL_SECS + 10,
            Some(&dd_v1),
        ),
        FreshProfileRamLookup::Miss
    ));
    assert_eq!(ram_cache.len(), 0);

    crate::profile_provider::skins::clear_skins_ram_cache();
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn test_background_lz4_save_shares_arc_with_ram_and_persists_valid_envelope() {
    let dir = std::env::temp_dir().join(format!(
        "schumazgg_profile_bg_save_{}",
        std::process::id()
    ));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();

    let ram_cache = ProfileRamCache::new();
    let now = crate::storage::now_unix_secs();
    let profile = make_profile(99201);
    let profile_arc = Arc::new(profile.clone());

    ram_cache.insert(Arc::clone(&profile_arc), now, AppLocale::PtBr, "16.24.1", now);
    let save_handle = spawn_save_profile_to_dir(
        dir.clone(),
        Arc::clone(&profile_arc),
        "16.24.1".to_string(),
    );

    // RAM cache already serves the shared Arc immediately without waiting for disk I/O
    let ram_hit = ram_cache
        .get_raw(99201, now)
        .expect("RAM entry must be visible immediately");
    assert!(Arc::ptr_eq(&ram_hit.profile, &profile_arc));

    // Background async .lz4 write finishes cleanly and round-trips to disk
    save_handle
        .await
        .expect("background task must not panic")
        .expect("async .lz4 write must succeed");
    let loaded = load_profile_from_dir(&dir, 99201, crate::storage::now_unix_secs())
        .expect("persisted .lz4 profile must deserialize cleanly");
    assert_eq!(loaded.profile.summoner.summoner_id, profile.summoner.summoner_id);
    assert_eq!(loaded.profile.summoner.game_name, profile.summoner.game_name);
    assert_eq!(loaded.profile.ranked_stats.len(), profile.ranked_stats.len());

    // summoner_id == 0 is a no-op
    let zero_profile = Arc::new(make_profile(0));
    save_profile_to_dir_async(&dir, zero_profile, "16.24.1")
        .await
        .expect("zero summoner_id should be ignored");
    assert!(!profile_cache_file_path(&dir, 0).exists());

    let _ = std::fs::remove_dir_all(&dir);
}
