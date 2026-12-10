use super::cache::get_ddragon_cache_store;
use super::disk::{
    DataDragonDiskBundle, ddragon_metadata_file_path, hydrate_ddragon_from_dir_async,
    load_ddragon_bundle_from_dir, load_ddragon_bundle_from_dir_async,
    save_ddragon_arc_bundle_to_dir_async, save_ddragon_bundle_to_dir_async,
};
use crate::build_provider::items::{
    TEST_CLASSIFICATION_MUTEX, normalize_tear_item_dynamic, set_dynamic_item_classifications,
};
use crate::build_provider::models::{DataDragonCache, ItemClassificationCache};
use crate::models::{AppLocale, ArenaAugmentMetadata, ChampionMetadata};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};

static TEST_DIR_SEQ: AtomicU64 = AtomicU64::new(1);

fn temp_ddragon_dir(label: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "schumaz_dd_disk_{}_{}_{}",
        label,
        std::process::id(),
        TEST_DIR_SEQ.fetch_add(1, Ordering::Relaxed),
    ));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

#[tokio::test]
async fn test_ddragon_async_disk_roundtrip_and_arc_serialization_parity() {
    let dir = temp_ddragon_dir("roundtrip");

    assert!(
        load_ddragon_bundle_from_dir_async(&dir, AppLocale::PtBr)
            .await
            .is_none()
    );

    let mut champions = HashMap::new();
    champions.insert(
        103,
        ChampionMetadata {
            champion_id: 103,
            key_name: "Ahri".to_string(),
            display_name: "Ahri".to_string(),
            icon_url: "https://ddragon.leagueoflegends.com/cdn/16.32.1/img/champion/Ahri.png"
                .to_string(),
        },
    );
    let mut classifications = ItemClassificationCache::default();
    classifications.evolved_fallbacks.insert(9961, 9960);

    let bundle = DataDragonDiskBundle {
        ddragon: DataDragonCache {
            version: "16.32.1".to_string(),
            champions,
            ..Default::default()
        },
        item_classifications: Some(classifications.clone()),
    };

    save_ddragon_bundle_to_dir_async(&dir, AppLocale::PtBr, &bundle)
        .await
        .unwrap();
    assert!(ddragon_metadata_file_path(&dir, AppLocale::PtBr).exists());

    let loaded = load_ddragon_bundle_from_dir_async(&dir, AppLocale::PtBr)
        .await
        .expect("async bundle load must succeed");
    assert_eq!(loaded.ddragon.version, "16.32.1");
    assert_eq!(
        loaded.ddragon.champions.get(&103).map(|c| c.display_name.as_str()),
        Some("Ahri")
    );
    assert_eq!(
        loaded
            .item_classifications
            .as_ref()
            .and_then(|c| c.evolved_fallbacks.get(&9961).copied()),
        Some(9960)
    );

    // Zero-clone Arc wrapper must deserialize identically through both async and sync readers.
    let arc_ddragon = Arc::new(bundle.ddragon);
    save_ddragon_arc_bundle_to_dir_async(&dir, AppLocale::EnUs, arc_ddragon, Some(classifications))
        .await
        .unwrap();

    let from_async = load_ddragon_bundle_from_dir_async(&dir, AppLocale::EnUs)
        .await
        .expect("Arc-serialized bundle must load asynchronously");
    let from_sync = load_ddragon_bundle_from_dir(&dir, AppLocale::EnUs)
        .expect("Arc-serialized bundle must load synchronously");
    assert_eq!(from_async.ddragon.version, "16.32.1");
    assert_eq!(from_sync.ddragon.version, "16.32.1");
    assert_eq!(
        from_sync
            .item_classifications
            .as_ref()
            .and_then(|c| c.evolved_fallbacks.get(&9961).copied()),
        Some(9960)
    );

    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
#[allow(clippy::await_holding_lock)]
async fn test_hydrate_ddragon_from_dir_async_heals_markup_and_populates_l1_and_l2() {
    let _lock = TEST_CLASSIFICATION_MUTEX.lock().unwrap();
    let dir = temp_ddragon_dir("hydrate");

    let mut arena_augments = HashMap::new();
    arena_augments.insert(
        1048,
        ArenaAugmentMetadata {
            id: 1048,
            name: "Jeweled Gauntlet".to_string(),
            desc: "Gain %i:scaleCrit% Crit Chance and {{ Item_Keyword_OnHit }} effects.".to_string(),
            icon_url: "https://raw.communitydragon.org/latest/jg.png".to_string(),
            rarity: 8,
            ability_slot: None,
        },
    );
    let mut classifications = ItemClassificationCache::default();
    classifications.evolved_fallbacks.insert(9971, 9970);

    let bundle = DataDragonDiskBundle {
        ddragon: DataDragonCache {
            version: "16.33.1".to_string(),
            arena_augments,
            ..Default::default()
        },
        item_classifications: Some(classifications),
    };
    save_ddragon_bundle_to_dir_async(&dir, AppLocale::EnUs, &bundle)
        .await
        .unwrap();

    if let Ok(mut guard) = get_ddragon_cache_store().write() {
        guard.remove(&AppLocale::EnUs);
    }
    set_dynamic_item_classifications(ItemClassificationCache::default());
    assert_eq!(normalize_tear_item_dynamic(9971), 9971);

    let hydrated = hydrate_ddragon_from_dir_async(&dir, AppLocale::EnUs)
        .await
        .expect("async hydration must populate L1 from L2 disk");
    assert_eq!(hydrated.version, "16.33.1");
    assert_eq!(
        hydrated.arena_augments[&1048].desc,
        "Gain Crit Chance and On-Hit effects."
    );
    assert_eq!(normalize_tear_item_dynamic(9971), 9970);

    let l1_entry = get_ddragon_cache_store()
        .read()
        .unwrap()
        .get(&AppLocale::EnUs)
        .cloned()
        .expect("L1 RAM cache must contain hydrated locale");
    assert!(Arc::ptr_eq(&l1_entry, &hydrated));

    // Healed description must also be persisted back to L2 disk asynchronously.
    let reloaded = load_ddragon_bundle_from_dir_async(&dir, AppLocale::EnUs)
        .await
        .expect("healed L2 bundle must remain readable");
    assert_eq!(
        reloaded.ddragon.arena_augments[&1048].desc,
        "Gain Crit Chance and On-Hit effects."
    );

    let _ = std::fs::remove_dir_all(&dir);
}
