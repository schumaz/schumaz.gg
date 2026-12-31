use super::cache::get_ddragon_cache_store;
use super::disk::{
    DataDragonDiskBundle, ddragon_metadata_file_path, hydrate_ddragon_from_dir_async,
    load_ddragon_bundle_from_dir, load_ddragon_bundle_from_dir_async,
    save_ddragon_arc_bundle_to_dir_async, save_ddragon_bundle_to_dir_async,
};
use crate::build_provider::items::{
    TEST_CLASSIFICATION_MUTEX, normalize_tear_item_dynamic, set_dynamic_item_classifications,
    snapshot_dynamic_item_classifications,
};
use crate::build_provider::models::{DataDragonCache, ItemClassificationCache};
use crate::models::{AppLocale, ArenaAugmentMetadata, ChampionMetadata};
use serde::Serialize;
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
    classifications.boots.insert(3006);

    let bundle = DataDragonDiskBundle {
        ddragon: DataDragonCache {
            version: "16.32.1".to_string(),
            champions,
            item_classifications: Arc::new(classifications),
            ..Default::default()
        },
    };

    save_ddragon_bundle_to_dir_async(&dir, AppLocale::PtBr, &bundle)
        .await
        .unwrap();
    let pt_path = ddragon_metadata_file_path(&dir, AppLocale::PtBr);
    assert!(pt_path.exists());

    // Wire payload must not contain a duplicate top-level `item_classifications` field.
    let raw_bytes = std::fs::read(&pt_path).unwrap();
    let decompressed = lz4_flex::decompress_size_prepended(
        &raw_bytes[crate::storage::LZ4_ENVELOPE_HEADER_LEN..],
    )
    .unwrap();
    let top_level: HashMap<String, serde::de::IgnoredAny> =
        rmp_serde::from_slice(&decompressed).unwrap();
    assert_eq!(top_level.len(), 1);
    assert!(top_level.contains_key("ddragon"));
    assert!(
        !top_level.contains_key("item_classifications"),
        "DataDragonDiskBundle must not serialize duplicate top-level item_classifications"
    );

    let loaded = load_ddragon_bundle_from_dir_async(&dir, AppLocale::PtBr)
        .await
        .expect("async bundle load must succeed");
    assert_eq!(loaded.ddragon.version, "16.32.1");
    assert_eq!(
        loaded.ddragon.champions.get(&103).map(|c| c.display_name.as_str()),
        Some("Ahri")
    );
    assert_eq!(
        loaded.ddragon.item_classifications.evolved_fallbacks.get(&9961).copied(),
        Some(9960)
    );
    assert!(loaded.ddragon.item_classifications.boots.contains(&3006));

    // Zero-clone Arc wrapper must deserialize identically through both async and sync readers.
    let arc_ddragon = Arc::new(bundle.ddragon);
    save_ddragon_arc_bundle_to_dir_async(&dir, AppLocale::EnUs, arc_ddragon)
        .await
        .unwrap();

    let en_raw = std::fs::read(ddragon_metadata_file_path(&dir, AppLocale::EnUs)).unwrap();
    let en_decompressed = lz4_flex::decompress_size_prepended(
        &en_raw[crate::storage::LZ4_ENVELOPE_HEADER_LEN..],
    )
    .unwrap();
    let en_top_level: HashMap<String, serde::de::IgnoredAny> =
        rmp_serde::from_slice(&en_decompressed).unwrap();
    assert_eq!(en_top_level.len(), 1);
    assert!(!en_top_level.contains_key("item_classifications"));

    let from_async = load_ddragon_bundle_from_dir_async(&dir, AppLocale::EnUs)
        .await
        .expect("Arc-serialized bundle must load asynchronously");
    let from_sync = load_ddragon_bundle_from_dir(&dir, AppLocale::EnUs)
        .expect("Arc-serialized bundle must load synchronously");
    assert_eq!(from_async.ddragon.version, "16.32.1");
    assert_eq!(from_sync.ddragon.version, "16.32.1");
    assert_eq!(
        from_sync
            .ddragon
            .item_classifications
            .evolved_fallbacks
            .get(&9961)
            .copied(),
        Some(9960)
    );
    assert!(from_async.ddragon.item_classifications.boots.contains(&3006));

    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
#[allow(clippy::await_holding_lock)]
async fn test_legacy_bundle_with_top_level_item_classifications_reconstructs_on_load() {
    let _lock = TEST_CLASSIFICATION_MUTEX.lock().unwrap();
    let dir = temp_ddragon_dir("legacy_cls");

    #[derive(Serialize)]
    struct LegacyDiskBundle {
        ddragon: DataDragonCache,
        item_classifications: Option<ItemClassificationCache>,
    }

    let mut legacy_cls = ItemClassificationCache::default();
    legacy_cls.evolved_fallbacks.insert(9981, 9980);
    legacy_cls.completed.insert(3089);

    let legacy = LegacyDiskBundle {
        ddragon: DataDragonCache {
            version: "16.34.1".to_string(),
            ..Default::default()
        },
        item_classifications: Some(legacy_cls),
    };
    let path = ddragon_metadata_file_path(&dir, AppLocale::PtBr);
    crate::storage::write_lz4_envelope(&path, "16.34.1", &legacy).unwrap();

    if let Ok(mut guard) = get_ddragon_cache_store().write() {
        guard.remove(&AppLocale::PtBr);
    }
    set_dynamic_item_classifications(ItemClassificationCache::default());
    assert_eq!(normalize_tear_item_dynamic(9981), 9981);

    let hydrated = hydrate_ddragon_from_dir_async(&dir, AppLocale::PtBr)
        .await
        .expect("legacy v14 bundle must deserialize cleanly");
    assert_eq!(
        hydrated.item_classifications.evolved_fallbacks.get(&9981).copied(),
        Some(9980)
    );
    assert!(hydrated.item_classifications.completed.contains(&3089));
    assert_eq!(normalize_tear_item_dynamic(9981), 9980);
    assert!(Arc::ptr_eq(
        &hydrated.item_classifications,
        &snapshot_dynamic_item_classifications(),
    ));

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
            item_classifications: Arc::new(classifications),
            ..Default::default()
        },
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
    assert!(Arc::ptr_eq(
        &hydrated.item_classifications,
        &snapshot_dynamic_item_classifications(),
    ));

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
    assert_eq!(
        reloaded
            .ddragon
            .item_classifications
            .evolved_fallbacks
            .get(&9971)
            .copied(),
        Some(9970)
    );

    let _ = std::fs::remove_dir_all(&dir);
}
