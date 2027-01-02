use std::fs;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

use super::{DEFAULT_MAX_RAM_ENTRIES, TieredCache};
use crate::storage::lz4_cache::CACHE_SCHEMA_VERSION;
use crate::storage::paths::{atomic_write_async, next_test_seq};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
struct TestPayload {
    champion: String,
    items: Vec<u32>,
}

#[tokio::test]
async fn test_tiered_cache_async_disk_roundtrip_and_corrupt_discard() {
    let dir = std::env::temp_dir().join(format!(
        "schumazgg_tiered_async_test_{}_{}",
        std::process::id(),
        next_test_seq()
    ));
    let _ = fs::remove_dir_all(&dir);
    let cache: TieredCache<String, TestPayload> = TieredCache::new();
    let file_path = dir.join("nested").join("ahri.lz4");

    assert!(cache.read_disk_async(&file_path).await.is_none());

    let payload = TestPayload {
        champion: "Ahri".to_string(),
        items: vec![6655, 3020, 4645],
    };
    cache
        .write_disk_at_async(&file_path, "16.22", &payload, 1_700_000_123)
        .await
        .unwrap();

    let loaded = cache.read_disk_async(&file_path).await.unwrap();
    assert_eq!(loaded.schema_version, CACHE_SCHEMA_VERSION);
    assert_eq!(loaded.created_at_unix, 1_700_000_123);
    assert_eq!(loaded.patch, "16.22");
    assert_eq!(loaded.payload, payload);

    let updated = TestPayload {
        champion: "Ahri".to_string(),
        items: vec![6655, 3020, 3089],
    };
    cache
        .write_disk_async(&file_path, "16.23", &updated)
        .await
        .unwrap();

    let reloaded = cache.read_disk_async(&file_path).await.unwrap();
    assert_eq!(reloaded.patch, "16.23");
    assert_eq!(reloaded.payload, updated);
    assert!(reloaded.created_at_unix > 0);

    // Corrupt payloads are discarded cleanly without panicking.
    atomic_write_async(&file_path, b"corrupt-lz4".to_vec())
        .await
        .unwrap();
    assert!(cache.read_disk_async(&file_path).await.is_none());
    assert!(!file_path.exists());

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn test_tiered_cache_enforces_max_entries_with_lru_eviction() {
    let default_cache: TieredCache<String, u32> = TieredCache::new();
    assert_eq!(default_cache.max_entries(), DEFAULT_MAX_RAM_ENTRIES);

    let zero_cap: TieredCache<String, u32> = TieredCache::with_max_entries(0);
    zero_cap.insert_ram("ignored".to_string(), "16.24", 1);
    assert_eq!(zero_cap.ram_len(), 0);

    let cache: TieredCache<String, u32> = TieredCache::with_max_entries(2);
    assert_eq!(cache.max_entries(), 2);

    // Identical timestamps verify deterministic monotonic LRU ordering without clock skew.
    let base = Instant::now();
    cache.insert_ram_at("a".to_string(), base, "16.24", 1);
    cache.insert_ram_at("b".to_string(), base, "16.24", 2);
    assert_eq!(cache.ram_len(), 2);

    // Promote "a" via a fresh read, then ensure a rejected inspection does not promote "b".
    assert_eq!(cache.get_ram_at(&"a".to_string(), None, base).unwrap().payload, 1);
    assert!(cache.get_ram_with_at(&"b".to_string(), None, base, |_| Option::<u32>::None).is_none());

    // Inserting "c" must evict least-recently-used "b", preserving "a".
    cache.insert_ram_at("c".to_string(), base, "16.24", 3);
    assert_eq!(cache.ram_len(), 2);
    assert!(cache.get_ram_at(&"b".to_string(), None, base).is_none());
    assert_eq!(cache.get_ram_at(&"a".to_string(), None, base).unwrap().payload, 1);
    assert_eq!(cache.get_ram_at(&"c".to_string(), None, base).unwrap().payload, 3);

    // Updating an existing key refreshes its value & recency without evicting the other entry.
    cache.insert_ram_at("a".to_string(), base, "16.25", 10);
    assert_eq!(cache.ram_len(), 2);

    // Next new key evicts "c" because "a" was just refreshed.
    cache.insert_ram_at("d".to_string(), base, "16.25", 4);
    assert_eq!(cache.ram_len(), 2);
    assert!(cache.get_ram_at(&"c".to_string(), None, base).is_none());
    assert_eq!(cache.get_ram_at(&"a".to_string(), None, base).unwrap().payload, 10);
    assert_eq!(cache.get_ram_at(&"d".to_string(), None, base).unwrap().payload, 4);
}

#[test]
fn test_tiered_cache_prunes_expired_entries_before_eviction() {
    let cache: TieredCache<String, u32> = TieredCache::with_max_entries(2);
    let base = Instant::now();

    cache.insert_ram_at_with_ttl(
        "short".to_string(),
        base,
        "16.24",
        1,
        Some(Duration::from_secs(10)),
    );
    cache.insert_ram_at("fresh".to_string(), base + Duration::from_secs(1), "16.24", 2);

    // Make "short" MORE recently accessed than "fresh" before it expires.
    assert_eq!(
        cache
            .get_ram_at(&"short".to_string(), None, base + Duration::from_secs(2))
            .unwrap()
            .payload,
        1
    );

    // At base + 15s, "short" is expired and must be pruned first so "fresh" is NOT evicted.
    cache.insert_ram_at("new".to_string(), base + Duration::from_secs(15), "16.24", 3);
    assert_eq!(cache.ram_len(), 2);
    assert!(
        cache
            .get_ram_at(&"short".to_string(), None, base + Duration::from_secs(15))
            .is_none()
    );
    assert_eq!(
        cache
            .get_ram_at(&"fresh".to_string(), None, base + Duration::from_secs(15))
            .unwrap()
            .payload,
        2
    );
    assert_eq!(
        cache
            .get_ram_at(&"new".to_string(), None, base + Duration::from_secs(15))
            .unwrap()
            .payload,
        3
    );
}

#[test]
fn test_tiered_cache_lazy_prunes_expired_entry_on_read() {
    let cache: TieredCache<String, u32> = TieredCache::with_max_entries(4);
    let base = Instant::now();

    cache.insert_ram_at_with_ttl(
        "entry_ttl".to_string(),
        base,
        "16.24",
        1,
        Some(Duration::from_secs(10)),
    );
    cache.insert_ram_at("read_ttl".to_string(), base, "16.24", 2);
    assert_eq!(cache.ram_len(), 2);

    // Both entries are still fresh before their respective TTLs elapse.
    assert!(
        cache
            .get_ram_at(
                &"entry_ttl".to_string(),
                Some(Duration::from_secs(30)),
                base + Duration::from_secs(9)
            )
            .is_some()
    );
    assert!(
        cache
            .get_ram_at(
                &"read_ttl".to_string(),
                Some(Duration::from_secs(30)),
                base + Duration::from_secs(9)
            )
            .is_some()
    );

    // Reading "entry_ttl" after its entry max_ttl lazily removes it even with a longer read TTL.
    assert!(
        cache
            .get_ram_at(
                &"entry_ttl".to_string(),
                Some(Duration::from_secs(600)),
                base + Duration::from_secs(10)
            )
            .is_none()
    );
    assert_eq!(cache.ram_len(), 1);

    // Reading "read_ttl" after the caller TTL lazily removes it as well.
    assert!(
        cache
            .get_ram_at(
                &"read_ttl".to_string(),
                Some(Duration::from_secs(30)),
                base + Duration::from_secs(30)
            )
            .is_none()
    );
    assert_eq!(cache.ram_len(), 0);
}

#[test]
fn test_tiered_cache_prune_expired_respects_entry_and_caller_ttls() {
    let cache: TieredCache<String, u32> = TieredCache::with_max_entries(8);
    let base = Instant::now();

    cache.insert_ram_at_with_ttl(
        "entry_expired".to_string(),
        base,
        "16.24",
        1,
        Some(Duration::from_secs(5)),
    );
    cache.insert_ram_at("old_no_max".to_string(), base, "16.24", 2);
    cache.insert_ram_at(
        "fresh_no_max".to_string(),
        base + Duration::from_secs(20),
        "16.24",
        3,
    );
    // Note: inserting "fresh_no_max" at base + 20s already pruned "entry_expired" proactively.
    assert_eq!(cache.ram_len(), 2);

    // Insert a second entry with a 5s max_ttl anchored at base + 20s to verify explicit pruning.
    cache.insert_ram_at_with_ttl(
        "entry_ttl_2".to_string(),
        base + Duration::from_secs(20),
        "16.24",
        4,
        Some(Duration::from_secs(5)),
    );
    assert_eq!(cache.ram_len(), 3);

    // Pruning with ttl = None removes only entries expired by their own max_ttl.
    assert_eq!(cache.prune_expired_at(None, base + Duration::from_secs(25)), 1);
    assert_eq!(cache.ram_len(), 2);

    // Pruning with caller ttl = 15s at base + 25s removes "old_no_max" (25s old), keeping "fresh_no_max" (5s old).
    assert_eq!(
        cache.prune_expired_at(Some(Duration::from_secs(15)), base + Duration::from_secs(25)),
        1
    );
    assert_eq!(cache.ram_len(), 1);
    assert_eq!(
        cache
            .get_ram_at(&"fresh_no_max".to_string(), None, base + Duration::from_secs(25))
            .unwrap()
            .payload,
        3
    );

    // Pruning with caller ttl = 5s at base + 25s empties the cache cleanly.
    assert_eq!(
        cache.prune_expired_at(Some(Duration::from_secs(5)), base + Duration::from_secs(25)),
        1
    );
    assert_eq!(cache.ram_len(), 0);
}

#[test]
fn test_tiered_cache_promote_ram_preserves_fresher_entry_and_replaces_expired() {
    let cache: TieredCache<String, u32> = TieredCache::with_max_entries(4);
    let key = "versions".to_string();

    // Missing key -> promoted into RAM with explicit max_ttl and stamp.
    assert!(cache.promote_ram_with_ttl_and_stamp(
        key.clone(),
        Some(Duration::from_secs(600)),
        "16.25",
        1,
        Some(Duration::from_secs(120)),
        "16.25.1|pt_BR|D",
    ));
    let promoted = cache
        .get_ram(&key, Some(Duration::from_secs(600)))
        .expect("promoted entry present");
    assert_eq!(promoted.payload, 1);
    assert_eq!(promoted.max_ttl, Some(Duration::from_secs(120)));
    assert_eq!(promoted.stamp, "16.25.1|pt_BR|D");

    // Existing fresh entry -> refused so concurrent fresher writes & stamps are never clobbered.
    assert!(!cache.promote_ram_with_ttl_and_stamp(
        key.clone(),
        Some(Duration::from_secs(600)),
        "16.24",
        2,
        Some(Duration::from_secs(60)),
        "16.24.1|en_US|F",
    ));
    let preserved = cache.get_ram(&key, Some(Duration::from_secs(600))).unwrap();
    assert_eq!(preserved.payload, 1);
    assert_eq!(preserved.stamp, "16.25.1|pt_BR|D");

    // Expired entry -> replaced cleanly by promotion with the new stamp.
    cache.insert_ram_with_ttl(key.clone(), "16.24", 3, Some(Duration::ZERO));
    assert!(cache.promote_ram_with_ttl_and_stamp(
        key.clone(),
        Some(Duration::from_secs(600)),
        "16.26",
        4,
        Some(Duration::from_secs(300)),
        "16.26.1|en_US|D",
    ));
    let replaced = cache
        .get_ram(&key, Some(Duration::from_secs(600)))
        .expect("replaced entry present");
    assert_eq!(replaced.payload, 4);
    assert_eq!(replaced.max_ttl, Some(Duration::from_secs(300)));
    assert_eq!(replaced.stamp, "16.26.1|en_US|D");
}
