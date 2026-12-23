mod actor;

use std::fs::{self, File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{self, RecvTimeoutError, SyncSender, TrySendError};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use self::actor::run_logger_actor;
use super::LogLevel;

pub const LOG_CHANNEL_CAPACITY: usize = 256;
pub const LOG_BUF_CAPACITY: usize = 8 * 1024;
pub const LOG_MAX_FILE_BYTES: u64 = 1024 * 1024;
pub const LOG_IDLE_FLUSH_MS: u64 = 500;
pub const LOG_FILE_NAME: &str = "schumazgg.log";
pub const LOG_BACKUP_FILE_NAME: &str = "schumazgg.log.1";
pub const LOGGER_THREAD_NAME: &str = "schumaz-logger";

const LOG_CONTROL_TIMEOUT: Duration = Duration::from_secs(2);
const LOG_CONTROL_RETRY_SLEEP: Duration = Duration::from_millis(5);

#[cfg(windows)]
const WIN_FILE_SHARE_ALL: u32 = 0x0000_0001 | 0x0000_0002 | 0x0000_0004;

pub(crate) enum LogCommand {
    Record { level: LogLevel, line: String },
    Flush(SyncSender<()>),
    Shutdown(SyncSender<()>),
}

enum SendControlOutcome {
    Sent,
    TimedOut,
    Disconnected,
}

fn is_logger_thread() -> bool {
    thread::current().name() == Some(LOGGER_THREAD_NAME)
}

fn send_command_with_timeout(
    tx: &SyncSender<LogCommand>,
    mut cmd: LogCommand,
    deadline: Instant,
) -> SendControlOutcome {
    loop {
        match tx.try_send(cmd) {
            Ok(()) => return SendControlOutcome::Sent,
            Err(TrySendError::Disconnected(_)) => return SendControlOutcome::Disconnected,
            Err(TrySendError::Full(returned_cmd)) => {
                let remaining = deadline.saturating_duration_since(Instant::now());
                if remaining.is_zero() {
                    return SendControlOutcome::TimedOut;
                }
                cmd = returned_cmd;
                thread::sleep(remaining.min(LOG_CONTROL_RETRY_SLEEP));
            }
        }
    }
}

/// Non-blocking handle communicating with the dedicated `"schumaz-logger"` actor thread.
pub struct LogWriterHandle {
    tx: SyncSender<LogCommand>,
    log_path: PathBuf,
    pending_dropped: Arc<AtomicU64>,
    dropped_total: Arc<AtomicU64>,
    join_handle: Mutex<Option<JoinHandle<()>>>,
}

impl LogWriterHandle {
    pub fn start(logs_dir: PathBuf) -> Result<Self, String> {
        Self::start_with_config(logs_dir, LOG_MAX_FILE_BYTES, LOG_CHANNEL_CAPACITY)
    }

    pub fn start_with_config(
        logs_dir: PathBuf,
        max_file_bytes: u64,
        channel_capacity: usize,
    ) -> Result<Self, String> {
        fs::create_dir_all(&logs_dir)
            .map_err(|e| format!("Failed to create logs dir {}: {e}", logs_dir.display()))?;

        let log_path = logs_dir.join(LOG_FILE_NAME);
        let backup_path = logs_dir.join(LOG_BACKUP_FILE_NAME);
        let (tx, rx) = mpsc::sync_channel::<LogCommand>(channel_capacity.max(1));
        let pending_dropped = Arc::new(AtomicU64::new(0));
        let dropped_total = Arc::new(AtomicU64::new(0));

        let actor_log_path = log_path.clone();
        let actor_pending_dropped = Arc::clone(&pending_dropped);
        let join = thread::Builder::new()
            .name(LOGGER_THREAD_NAME.to_string())
            .spawn(move || {
                run_logger_actor(
                    rx,
                    actor_log_path,
                    backup_path,
                    max_file_bytes.max(128),
                    actor_pending_dropped,
                );
            })
            .map_err(|e| format!("Failed to spawn {LOGGER_THREAD_NAME} thread: {e}"))?;

        Ok(Self {
            tx,
            log_path,
            pending_dropped,
            dropped_total,
            join_handle: Mutex::new(Some(join)),
        })
    }

    pub fn log_path(&self) -> &Path {
        &self.log_path
    }

    pub fn dropped_total(&self) -> u64 {
        self.dropped_total.load(Ordering::Relaxed)
    }

    /// Enqueues a log line without ever blocking the caller thread.
    /// Returns `true` when enqueued, or `false` when dropped due to channel saturation.
    pub fn try_send(&self, level: LogLevel, line: String) -> bool {
        match self.tx.try_send(LogCommand::Record { level, line }) {
            Ok(()) => true,
            Err(TrySendError::Full(_)) => {
                self.pending_dropped.fetch_add(1, Ordering::Relaxed);
                self.dropped_total.fetch_add(1, Ordering::Relaxed);
                false
            }
            Err(TrySendError::Disconnected(_)) => false,
        }
    }

    pub(crate) fn flush_with_timeout(&self, timeout: Duration) -> bool {
        if is_logger_thread() {
            return false;
        }
        let deadline = Instant::now() + timeout;
        let (ack_tx, ack_rx) = mpsc::sync_channel::<()>(1);
        match send_command_with_timeout(&self.tx, LogCommand::Flush(ack_tx), deadline) {
            SendControlOutcome::Sent => {
                let remaining = deadline.saturating_duration_since(Instant::now());
                ack_rx.recv_timeout(remaining).is_ok()
            }
            SendControlOutcome::TimedOut | SendControlOutcome::Disconnected => false,
        }
    }

    /// Requests a synchronous flush of all currently buffered log records (bounded timeout).
    /// Returns immediately without blocking if invoked from the `"schumaz-logger"` thread.
    pub fn flush(&self) {
        let _ = self.flush_with_timeout(LOG_CONTROL_TIMEOUT);
    }

    pub(crate) fn shutdown_with_timeout(&self, timeout: Duration) {
        if is_logger_thread() {
            return;
        }
        let deadline = Instant::now() + timeout;
        let (ack_tx, ack_rx) = mpsc::sync_channel::<()>(1);
        let should_join =
            match send_command_with_timeout(&self.tx, LogCommand::Shutdown(ack_tx), deadline) {
                SendControlOutcome::Sent => {
                    let remaining = deadline.saturating_duration_since(Instant::now());
                    !matches!(
                        ack_rx.recv_timeout(remaining),
                        Err(RecvTimeoutError::Timeout)
                    )
                }
                SendControlOutcome::Disconnected => true,
                SendControlOutcome::TimedOut => false,
            };
        if should_join
            && let Ok(mut guard) = self.join_handle.lock()
            && let Some(handle) = guard.take()
        {
            let _ = handle.join();
        }
    }

    /// Flushes remaining records and stops the background logger thread cleanly.
    /// Returns immediately without blocking if invoked from the `"schumaz-logger"` thread.
    pub fn shutdown(&self) {
        self.shutdown_with_timeout(LOG_CONTROL_TIMEOUT);
    }
}

/// Opens a log file with read/write/delete sharing on Windows so users can inspect or copy
/// `schumazgg.log` while the application is running.
pub(crate) fn open_shared_log_file(path: &Path, truncate: bool) -> std::io::Result<File> {
    let mut opts = OpenOptions::new();
    opts.create(true)
        .write(true)
        .truncate(truncate)
        .append(!truncate);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        opts.share_mode(WIN_FILE_SHARE_ALL);
    }
    opts.open(path)
}

/// Synchronously appends a single sanitized crash line directly to disk before `panic = "abort"`.
pub fn write_panic_sync(log_path: &Path, line: &str) {
    if let Some(parent) = log_path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if let Ok(mut file) = open_shared_log_file(log_path, false) {
        let _ = file.write_all(line.as_bytes());
        let _ = file.write_all(b"\n");
        let _ = file.flush();
    }
}

#[cfg(test)]
#[path = "writer_tests.rs"]
mod tests;
