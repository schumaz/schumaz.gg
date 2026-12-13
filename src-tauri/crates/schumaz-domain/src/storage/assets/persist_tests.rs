use super::*;
use std::sync::atomic::AtomicBool;
use tokio::sync::oneshot;

#[tokio::test]
async fn test_background_write_error_releases_pending_entry_and_bytes() {
    let pending = Arc::new(PendingAssetWrites::new());
    let path = PathBuf::from("cache/assets/fail.png");
    let payload = Bytes::from_static(b"png-bytes");

    let scheduled = pending.schedule_write_with(path.clone(), payload, "image/png", |_, _| async {
        Err("simulated disk full".to_string())
    });
    assert!(scheduled);

    pending.wait_for_path(&path).await;
    assert!(pending.get(&path).is_none());
    assert_eq!(pending.queued_bytes(), 0);
}

#[tokio::test]
async fn test_pending_write_budget_rejects_excess_without_blocking() {
    let pending = Arc::new(PendingAssetWrites::with_limits(1, 8));
    let (release_tx, release_rx) = oneshot::channel::<()>();

    let first_path = PathBuf::from("cache/assets/first.png");
    let second_path = PathBuf::from("cache/assets/second.png");

    let first_ok = pending.schedule_write_with(
        first_path.clone(),
        Bytes::from_static(b"123456"),
        "image/png",
        move |_, _| async move {
            let _ = release_rx.await;
            Ok(())
        },
    );
    assert!(first_ok);
    assert_eq!(pending.queued_bytes(), 6);

    // 6 + 4 > 8 byte budget: rejected immediately without blocking or growing queued_bytes.
    let second_ok = pending.schedule_write_with(
        second_path.clone(),
        Bytes::from_static(b"1234"),
        "image/png",
        |_, _| async { Ok(()) },
    );
    assert!(!second_ok);
    assert!(pending.get(&second_path).is_none());
    assert_eq!(pending.queued_bytes(), 6);

    let _ = release_tx.send(());
    pending.wait_for_path(&first_path).await;
    assert_eq!(pending.queued_bytes(), 0);
}

#[tokio::test]
async fn test_invalidate_dir_cancels_queued_writes_and_clears_ram() {
    let pending = Arc::new(PendingAssetWrites::with_limits(1, 1024));
    let (started_tx, started_rx) = oneshot::channel::<()>();
    let (release_tx, release_rx) = oneshot::channel::<()>();

    let dir = PathBuf::from("cache/assets_clear_test");
    let active_path = dir.join("active.png");
    let queued_path = dir.join("queued.png");
    let queued_writer_ran = Arc::new(AtomicBool::new(false));
    let queued_writer_ran_c = Arc::clone(&queued_writer_ran);

    assert!(pending.schedule_write_with(
        active_path.clone(),
        Bytes::from_static(b"active"),
        "image/png",
        move |_, _| async move {
            let _ = started_tx.send(());
            let _ = release_rx.await;
            Ok(())
        },
    ));
    let _ = started_rx.await;

    // Second write waits on the single-permit write semaphore.
    assert!(pending.schedule_write_with(
        queued_path.clone(),
        Bytes::from_static(b"queued"),
        "image/png",
        move |_, _| async move {
            queued_writer_ran_c.store(true, Ordering::SeqCst);
            Ok(())
        },
    ));
    assert!(pending.get(&queued_path).is_some());

    // Clearing the directory drops pending entries immediately and skips queued disk writes.
    pending.invalidate_dir(&dir);
    assert!(pending.get(&active_path).is_none());
    assert!(pending.get(&queued_path).is_none());
    assert_eq!(pending.queued_bytes(), 0);

    let _ = release_tx.send(());
    tokio::task::yield_now().await;
    tokio::time::sleep(std::time::Duration::from_millis(20)).await;
    assert!(!queued_writer_ran.load(Ordering::SeqCst));
}
