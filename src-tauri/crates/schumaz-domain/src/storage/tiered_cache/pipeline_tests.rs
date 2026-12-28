use std::fs;
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Duration;

use serde::{Deserialize, Serialize};

use super::{
    DiskCacheHit, TieredCache, TieredDiskLookup, TieredFetchOutcome, TieredResolutionSource,
};
use crate::storage::paths::next_test_seq;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
struct PipelinePayload {
    champion: String,
    items: Vec<u32>,
}

#[tokio::test]
async fn test_tiered_cache_resolve_with_disk_pipeline_ram_singleflight_disk_and_stale() {
    let dir = std::env::temp_dir().join(format!(
        "schumazgg_tiered_pipeline_test_{}_{}",
        std::process::id(),
        next_test_seq()
    ));
    let _ = fs::remove_dir_all(&dir);
    let file_path = dir.join("ahri.lz4");
    let cache: Arc<TieredCache<String, PipelinePayload>> = Arc::new(TieredCache::new());
    let fetches = Arc::new(AtomicUsize::new(0));
    let sources: Arc<std::sync::Mutex<Vec<TieredResolutionSource>>> =
        Arc::new(std::sync::Mutex::new(Vec::new()));

    // 1. Concurrent misses coalesce via Singleflight, persist to disk + RAM, and record one Network source.
    let mut handles = Vec::new();
    for _ in 0..4 {
        let (c, f, s, p) = (
            Arc::clone(&cache),
            Arc::clone(&fetches),
            Arc::clone(&sources),
            file_path.clone(),
        );
        handles.push(tokio::spawn(async move {
            c.resolve_with_disk(
                TieredDiskLookup {
                    key: "ahri".to_string(),
                    ram_ttl: Some(Duration::from_secs(60)),
                    disk_path: Some(&p),
                },
                |e| Some(e.payload),
                Err,
                |_| {
                    let f = Arc::clone(&f);
                    async move {
                        f.fetch_add(1, Ordering::SeqCst);
                        tokio::time::sleep(Duration::from_millis(20)).await;
                        Ok(TieredFetchOutcome::network_persisted(
                            PipelinePayload {
                                champion: "Ahri".to_string(),
                                items: vec![6655],
                            },
                            "16.22",
                            1_700_000_000,
                            None,
                        ))
                    }
                },
                |src| s.lock().unwrap().push(src),
            )
            .await
            .unwrap()
        }));
    }
    for h in handles {
        assert_eq!(h.await.unwrap().champion, "Ahri");
    }
    assert_eq!(fetches.load(Ordering::SeqCst), 1);
    assert_eq!(*sources.lock().unwrap(), vec![TieredResolutionSource::Network]);

    // 2. Subsequent lookup hits L1 RAM directly without hitting disk or network.
    let ram_val = cache
        .resolve_with_disk(
            TieredDiskLookup {
                key: "ahri".to_string(),
                ram_ttl: Some(Duration::from_secs(60)),
                disk_path: Some(&file_path),
            },
            |e| Some(e.payload),
            |_| unreachable!("RAM hit must short-circuit before disk"),
            |_| async { unreachable!("RAM hit must short-circuit before fetch") },
            |src| sources.lock().unwrap().push(src),
        )
        .await
        .unwrap();
    assert_eq!(ram_val.items, vec![6655]);
    assert_eq!(
        *sources.lock().unwrap().last().unwrap(),
        TieredResolutionSource::RamHit
    );

    // 3. After RAM eviction, fresh L2 disk hit promotes back to RAM without calling fetch.
    cache.clear_ram();
    let disk_val = cache
        .resolve_with_disk(
            TieredDiskLookup {
                key: "ahri".to_string(),
                ram_ttl: Some(Duration::from_secs(60)),
                disk_path: Some(&file_path),
            },
            |e| Some(e.payload),
            |env| {
                Ok(DiskCacheHit {
                    payload: env.payload,
                    patch: env.patch,
                    ram_max_ttl: None,
                    ram_stamp: String::new(),
                })
            },
            |_| async { unreachable!("Fresh disk hit must short-circuit before fetch") },
            |src| sources.lock().unwrap().push(src),
        )
        .await
        .unwrap();
    assert_eq!(disk_val.items, vec![6655]);
    assert_eq!(cache.ram_len(), 1);
    assert_eq!(
        *sources.lock().unwrap().last().unwrap(),
        TieredResolutionSource::DiskHit
    );

    // 4. Expired disk envelope is passed to fetch for stale-while-error fallback without repopulating RAM.
    cache.clear_ram();
    let stale_val = cache
        .resolve_with_disk(
            TieredDiskLookup {
                key: "ahri".to_string(),
                ram_ttl: Some(Duration::from_secs(60)),
                disk_path: Some(&file_path),
            },
            |e| Some(e.payload),
            Err,
            |disk_env| async move {
                let env = disk_env.expect("stale disk envelope must be forwarded to loader");
                Ok(TieredFetchOutcome::stale_fallback(env.payload))
            },
            |src| sources.lock().unwrap().push(src),
        )
        .await
        .unwrap();
    assert_eq!(stale_val.champion, "Ahri");
    assert_eq!(cache.ram_len(), 0);
    assert_eq!(
        *sources.lock().unwrap().last().unwrap(),
        TieredResolutionSource::StaleFallback
    );

    let _ = fs::remove_dir_all(&dir);
}

#[derive(Debug, Serialize, Deserialize)]
struct CountedDiskPayload {
    id: u32,
    #[serde(skip)]
    clones: Option<Arc<AtomicUsize>>,
}

impl Clone for CountedDiskPayload {
    fn clone(&self) -> Self {
        if let Some(ref counter) = self.clones {
            counter.fetch_add(1, Ordering::SeqCst);
        }
        Self {
            id: self.id,
            clones: self.clones.clone(),
        }
    }
}

#[tokio::test]
async fn test_resolve_with_disk_avoids_redundant_clones_without_waiters() {
    let dir = std::env::temp_dir().join(format!(
        "schumazgg_tiered_clone_test_{}_{}",
        std::process::id(),
        next_test_seq()
    ));
    let _ = fs::remove_dir_all(&dir);
    let file_path = dir.join("lux.lz4");
    let cache: TieredCache<String, CountedDiskPayload> = TieredCache::new();

    // 1. Uncached network fetch with no waiters performs zero payload clones.
    let uncached_clones = Arc::new(AtomicUsize::new(0));
    let uncached = cache
        .resolve_with_disk(
            TieredDiskLookup {
                key: "lux-uncached".to_string(),
                ram_ttl: Some(Duration::from_secs(60)),
                disk_path: None,
            },
            |e| Some(e.payload),
            Err,
            |_| {
                let c = Arc::clone(&uncached_clones);
                async move {
                    Ok(TieredFetchOutcome::network_uncached(CountedDiskPayload {
                        id: 1,
                        clones: Some(c),
                    }))
                }
            },
            |_| {},
        )
        .await
        .unwrap();
    assert_eq!(uncached.id, 1);
    assert_eq!(uncached_clones.load(Ordering::SeqCst), 0);

    // 2. Disk + RAM persisted fetch with no waiters clones once (shared across disk encode and RAM).
    let persisted_clones = Arc::new(AtomicUsize::new(0));
    let persisted = cache
        .resolve_with_disk(
            TieredDiskLookup {
                key: "lux".to_string(),
                ram_ttl: Some(Duration::from_secs(60)),
                disk_path: Some(&file_path),
            },
            |e| Some(e.payload),
            Err,
            |_| {
                let c = Arc::clone(&persisted_clones);
                async move {
                    Ok(TieredFetchOutcome::network_persisted(
                        CountedDiskPayload {
                            id: 2,
                            clones: Some(c),
                        },
                        "16.22",
                        1_700_000_000,
                        None,
                    ))
                }
            },
            |_| {},
        )
        .await
        .unwrap();
    assert_eq!(persisted.id, 2);
    assert_eq!(persisted_clones.load(Ordering::SeqCst), 1);
    assert_eq!(cache.ram_len(), 1);
    assert!(file_path.exists());

    // 3. Fresh L2 disk hit moves the envelope payload into DiskCacheHit (0 clones in validate_disk;
    // only 1 clone total for RAM promotion when max_entries > 0, and 0 when max_entries == 0).
    cache.clear_ram();
    let disk_hit_clones = Arc::new(AtomicUsize::new(0));
    let disk_hit = cache
        .resolve_with_disk(
            TieredDiskLookup {
                key: "lux".to_string(),
                ram_ttl: Some(Duration::from_secs(60)),
                disk_path: Some(&file_path),
            },
            |e| Some(e.payload),
            |mut env| {
                env.payload.clones = Some(Arc::clone(&disk_hit_clones));
                Ok(DiskCacheHit {
                    payload: env.payload,
                    patch: env.patch,
                    ram_max_ttl: None,
                    ram_stamp: String::new(),
                })
            },
            |_| async { unreachable!("Fresh disk hit must short-circuit before fetch") },
            |_| {},
        )
        .await
        .unwrap();
    assert_eq!(disk_hit.id, 2);
    assert_eq!(disk_hit_clones.load(Ordering::SeqCst), 1);

    let no_ram_cache: TieredCache<String, CountedDiskPayload> = TieredCache::with_max_entries(0);
    let no_ram_clones = Arc::new(AtomicUsize::new(0));
    let no_ram_hit = no_ram_cache
        .resolve_with_disk(
            TieredDiskLookup {
                key: "lux".to_string(),
                ram_ttl: Some(Duration::from_secs(60)),
                disk_path: Some(&file_path),
            },
            |e| Some(e.payload),
            |mut env| {
                env.payload.clones = Some(Arc::clone(&no_ram_clones));
                Ok(DiskCacheHit {
                    payload: env.payload,
                    patch: env.patch,
                    ram_max_ttl: None,
                    ram_stamp: String::new(),
                })
            },
            |_| async { unreachable!("Fresh disk hit must short-circuit before fetch") },
            |_| {},
        )
        .await
        .unwrap();
    assert_eq!(no_ram_hit.id, 2);
    assert_eq!(no_ram_clones.load(Ordering::SeqCst), 0);

    let _ = fs::remove_dir_all(&dir);
}
