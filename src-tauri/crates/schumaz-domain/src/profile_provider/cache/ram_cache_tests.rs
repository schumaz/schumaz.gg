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

    ram_cache.insert(make_profile(1), now, AppLocale::PtBr, "16.24.1", now);
    ram_cache.insert(make_profile(2), now, AppLocale::PtBr, "16.24.1", now);
    assert_eq!(ram_cache.len(), 2);

    // Touch summoner 1 so summoner 2 becomes least recently used
    assert!(ram_cache.get_raw(1, now).is_some());

    // Inserting summoner 3 must evict summoner 2 and keep summoners 1 and 3
    ram_cache.insert(make_profile(3), now, AppLocale::PtBr, "16.24.1", now);
    assert_eq!(ram_cache.len(), 2);
    assert!(ram_cache.get_raw(1, now).is_some());
    assert!(ram_cache.get_raw(2, now).is_none());
    assert!(ram_cache.get_raw(3, now).is_some());

    // Trim evicts all entries and returns exact count
    assert_eq!(ram_cache.trim(), 2);
    assert_eq!(ram_cache.len(), 0);
}
