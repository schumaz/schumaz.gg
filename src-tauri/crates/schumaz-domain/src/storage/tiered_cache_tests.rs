use std::fs;

use serde::{Deserialize, Serialize};

use super::TieredCache;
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
