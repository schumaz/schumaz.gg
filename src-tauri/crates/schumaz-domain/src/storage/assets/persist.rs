use std::collections::HashMap;
use std::future::Future;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};

use bytes::Bytes;
use tokio::sync::{Notify, Semaphore};

use crate::storage::atomic_write_async;

const MAX_CONCURRENT_ASSET_WRITES: usize = 4;
const MAX_PENDING_ASSET_WRITE_BYTES: usize = 32 * 1024 * 1024;

struct PendingAssetEntry {
    generation: u64,
    bytes: Bytes,
    mime: &'static str,
}

#[derive(Default)]
struct PendingWritesState {
    entries: HashMap<PathBuf, PendingAssetEntry>,
    total_bytes: usize,
}

/// Coordinates non-blocking background disk persistence for freshly downloaded assets while
/// serving in-flight payloads directly from RAM so subsequent requests never race with disk I/O
/// or trigger duplicate CDN fetches.
pub(super) struct PendingAssetWrites {
    next_generation: AtomicU64,
    state: Mutex<PendingWritesState>,
    write_semaphore: Semaphore,
    max_pending_bytes: usize,
    notify: Notify,
}

struct PendingWriteGuard {
    pending: Arc<PendingAssetWrites>,
    path: PathBuf,
    generation: u64,
}

impl Drop for PendingWriteGuard {
    fn drop(&mut self) {
        self.pending.remove_if_matches(&self.path, self.generation);
    }
}

static GLOBAL_PENDING_ASSET_WRITES: OnceLock<Arc<PendingAssetWrites>> = OnceLock::new();

pub(super) fn global_pending_writes() -> &'static Arc<PendingAssetWrites> {
    GLOBAL_PENDING_ASSET_WRITES.get_or_init(|| Arc::new(PendingAssetWrites::new()))
}

impl PendingAssetWrites {
    pub(super) fn new() -> Self {
        Self::with_limits(MAX_CONCURRENT_ASSET_WRITES, MAX_PENDING_ASSET_WRITE_BYTES)
    }

    pub(super) fn with_limits(max_concurrent_writes: usize, max_pending_bytes: usize) -> Self {
        Self {
            next_generation: AtomicU64::new(1),
            state: Mutex::new(PendingWritesState::default()),
            write_semaphore: Semaphore::new(max_concurrent_writes.max(1)),
            max_pending_bytes,
            notify: Notify::new(),
        }
    }

    pub(super) fn get(&self, path: &Path) -> Option<(Bytes, &'static str)> {
        let state = self.state.lock().unwrap_or_else(|p| p.into_inner());
        state
            .entries
            .get(path)
            .map(|entry| (entry.bytes.clone(), entry.mime))
    }

    /// Enqueues an asynchronous atomic disk write without blocking the caller.
    ///
    /// Returns `true` when a background task was spawned, or `false` if the asset is already
    /// pending, the pending byte budget is full, or no Tokio runtime is active.
    pub(super) fn schedule_write(
        self: &Arc<Self>,
        path: PathBuf,
        bytes: Bytes,
        mime: &'static str,
    ) -> bool {
        self.schedule_write_with(path, bytes, mime, |dst, payload| async move {
            atomic_write_async(&dst, payload).await
        })
    }

    pub(super) fn schedule_write_with<F, Fut>(
        self: &Arc<Self>,
        path: PathBuf,
        bytes: Bytes,
        mime: &'static str,
        writer: F,
    ) -> bool
    where
        F: FnOnce(PathBuf, Bytes) -> Fut + Send + 'static,
        Fut: Future<Output = Result<(), String>> + Send + 'static,
    {
        let Ok(handle) = tokio::runtime::Handle::try_current() else {
            return false;
        };

        let generation = {
            let mut state = self.state.lock().unwrap_or_else(|p| p.into_inner());
            if state.entries.contains_key(&path) {
                return false;
            }
            let payload_len = bytes.len();
            if state.total_bytes.saturating_add(payload_len) > self.max_pending_bytes {
                crate::logging::log_warn(
                    "storage.assets",
                    format!(
                        "event=asset_write_queue_full queued_bytes={} payload_bytes={} limit_bytes={}",
                        state.total_bytes, payload_len, self.max_pending_bytes
                    ),
                );
                return false;
            }
            let generation = self.next_generation.fetch_add(1, Ordering::Relaxed);
            state.total_bytes = state.total_bytes.saturating_add(payload_len);
            state.entries.insert(
                path.clone(),
                PendingAssetEntry {
                    generation,
                    bytes: bytes.clone(),
                    mime,
                },
            );
            generation
        };

        let pending_for_task = Arc::clone(self);
        handle.spawn(async move {
            let _guard = PendingWriteGuard {
                pending: Arc::clone(&pending_for_task),
                path: path.clone(),
                generation,
            };
            let Ok(_permit) = pending_for_task.write_semaphore.acquire().await else {
                return;
            };
            if !pending_for_task.is_current(&path, generation) {
                return;
            }
            if let Err(err) = writer(path, bytes).await {
                crate::logging::log_warn(
                    "storage.assets",
                    format!("event=asset_io_error err={err}"),
                );
            }
        });

        true
    }

    /// Drops pending entries under `dir` so cleared image caches neither serve stale in-flight
    /// bytes from RAM nor write queued payloads after cache eviction.
    pub(crate) fn invalidate_dir(&self, dir: &Path) {
        let removed_any = {
            let mut state = self.state.lock().unwrap_or_else(|p| p.into_inner());
            let PendingWritesState {
                entries,
                total_bytes,
            } = &mut *state;
            let before = entries.len();
            entries.retain(|path, entry| {
                if path.starts_with(dir) {
                    *total_bytes = total_bytes.saturating_sub(entry.bytes.len());
                    false
                } else {
                    true
                }
            });
            entries.len() != before
        };
        if removed_any {
            self.notify.notify_waiters();
        }
    }

    fn is_current(&self, path: &Path, generation: u64) -> bool {
        let state = self.state.lock().unwrap_or_else(|p| p.into_inner());
        state
            .entries
            .get(path)
            .is_some_and(|entry| entry.generation == generation)
    }

    fn remove_if_matches(&self, path: &Path, generation: u64) {
        let removed = {
            let mut state = self.state.lock().unwrap_or_else(|p| p.into_inner());
            if state
                .entries
                .get(path)
                .is_some_and(|entry| entry.generation == generation)
            {
                if let Some(entry) = state.entries.remove(path) {
                    state.total_bytes = state.total_bytes.saturating_sub(entry.bytes.len());
                }
                true
            } else {
                false
            }
        };
        if removed {
            self.notify.notify_waiters();
        }
    }

    #[cfg(test)]
    pub(super) async fn wait_for_path(&self, path: &Path) {
        loop {
            let notified = self.notify.notified();
            tokio::pin!(notified);
            notified.as_mut().enable();
            {
                let state = self.state.lock().unwrap_or_else(|p| p.into_inner());
                if !state.entries.contains_key(path) {
                    return;
                }
            }
            notified.await;
        }
    }

    #[cfg(test)]
    pub(super) async fn wait_for_dir(&self, dir: &Path) {
        loop {
            let notified = self.notify.notified();
            tokio::pin!(notified);
            notified.as_mut().enable();
            {
                let state = self.state.lock().unwrap_or_else(|p| p.into_inner());
                if !state.entries.keys().any(|path| path.starts_with(dir)) {
                    return;
                }
            }
            notified.await;
        }
    }

    #[cfg(test)]
    pub(super) fn queued_bytes(&self) -> usize {
        self.state
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .total_bytes
    }
}

#[cfg(test)]
#[path = "persist_tests.rs"]
mod tests;
