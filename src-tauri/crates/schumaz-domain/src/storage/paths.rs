use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

pub const LAZY_TOUCH_MTIME_INTERVAL_SECS: u64 = 12 * 3600;
const ATOMIC_RENAME_RETRY_DELAYS_MS: [u64; 4] = [5, 15, 35, 75];
static TEMP_FILE_SEQ: AtomicU64 = AtomicU64::new(1);
static GLOBAL_APP_PATHS: OnceLock<AppPaths> = OnceLock::new();

#[derive(Debug, Clone)]
pub struct AppPaths {
    pub root: PathBuf,
    pub config_dir: PathBuf,
    pub cache_dir: PathBuf,
    pub logs_dir: PathBuf,
    pub webview_dir: PathBuf,
    pub ddragon_dir: PathBuf,
    pub opgg_dir: PathBuf,
    pub opgg_versions_dir: PathBuf,
    pub opgg_positions_dir: PathBuf,
    pub opgg_builds_dir: PathBuf,
    pub opgg_ranked_dir: PathBuf,
    pub opgg_aram_dir: PathBuf,
    pub opgg_arena_dir: PathBuf,
    pub profile_dir: PathBuf,
    pub assets_dir: PathBuf,
}

impl AppPaths {
    pub fn from_root(root: PathBuf) -> Self {
        let cache_dir = root.join("Cache");
        let opgg_dir = cache_dir.join("opgg");
        Self {
            config_dir: root.join("Config"),
            logs_dir: root.join("Logs"),
            webview_dir: root.join("WebView"),
            ddragon_dir: cache_dir.join("ddragon"),
            opgg_versions_dir: opgg_dir.join("versions"),
            opgg_positions_dir: opgg_dir.join("positions"),
            opgg_builds_dir: opgg_dir.join("builds"),
            opgg_ranked_dir: opgg_dir.join("ranked"),
            opgg_aram_dir: opgg_dir.join("aram"),
            opgg_arena_dir: opgg_dir.join("arena"),
            profile_dir: cache_dir.join("profile"),
            assets_dir: cache_dir.join("assets"),
            root,
            cache_dir,
            opgg_dir,
        }
    }

    /// Official Windows directory: `%LOCALAPPDATA%\schumazgg\`
    /// Uses `local_data.join("schumazgg")` rather than `app_local_data_dir()`.
    pub fn from_local_data_dir(local_data: PathBuf) -> Self {
        Self::from_root(local_data.join("schumazgg"))
    }

    pub fn ensure_dirs(&self) -> Result<(), String> {
        // Only leaf directories are listed; `create_dir_all` creates parent ancestors (`root`, `Cache`, `opgg`).
        for dir in [
            &self.config_dir,
            &self.logs_dir,
            &self.webview_dir,
            &self.ddragon_dir,
            &self.opgg_versions_dir,
            &self.opgg_positions_dir,
            &self.opgg_builds_dir,
            &self.opgg_ranked_dir,
            &self.opgg_aram_dir,
            &self.opgg_arena_dir,
            &self.profile_dir,
            &self.assets_dir,
        ] {
            fs::create_dir_all(dir)
                .map_err(|e| format!("Failed to create directory {}: {e}", dir.display()))?;
        }
        Ok(())
    }

    pub fn user_settings_ini_path(&self) -> PathBuf {
        self.config_dir.join("UserSettings.ini")
    }

    pub fn log_file_path(&self) -> PathBuf {
        self.logs_dir.join("schumazgg.log")
    }

    pub fn lcu_lockfile_cache_path(&self) -> PathBuf {
        self.config_dir.join("lcu_lockfile_path.txt")
    }
}

pub fn set_global_paths(paths: AppPaths) {
    let _ = GLOBAL_APP_PATHS.set(paths);
}

pub fn global_paths() -> Option<&'static AppPaths> {
    GLOBAL_APP_PATHS.get()
}

pub fn now_unix_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

pub fn fnv1a_64(input: &str) -> u64 {
    let mut hash: u64 = 0xcbf29ce484222325;
    for b in input.as_bytes() {
        hash ^= *b as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    hash
}

pub fn fnv1a_128_hex(input: &str) -> String {
    let h1 = fnv1a_64(input);
    let mut h2: u64 = 0x9e3779b97f4a7c15;
    for b in input.as_bytes().iter().rev() {
        h2 ^= *b as u64;
        h2 = h2.wrapping_mul(0xbf58476d1ce4e5b9);
    }
    format!("{h1:016x}{h2:016x}")
}

pub fn sanitize_key_component(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len().min(64));
    for ch in raw.chars() {
        if ch.is_ascii_alphanumeric() || ch == '_' || ch == '-' || ch == '.' {
            out.push(ch);
        } else {
            out.push('_');
        }
        if out.len() >= 64 {
            break;
        }
    }
    if out.is_empty() {
        "default".to_string()
    } else {
        out
    }
}

pub(super) fn is_retryable_rename_error(err: &std::io::Error) -> bool {
    matches!(err.raw_os_error(), Some(5 | 32))
}

fn write_temp_sibling(path: &Path, bytes: &[u8]) -> Result<PathBuf, String> {
    if let Some(parent) = path.parent()
        && !parent.as_os_str().is_empty()
    {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create parent dir {}: {e}", parent.display()))?;
    }
    let seq = TEMP_FILE_SEQ.fetch_add(1, Ordering::Relaxed);
    let file_name = path.file_name().and_then(|n| n.to_str()).unwrap_or("cache");
    let tmp_path = path.with_file_name(format!("{file_name}.{}.{seq}.tmp", std::process::id()));

    let mut file = fs::File::create(&tmp_path)
        .map_err(|e| format!("Failed to create temp file {}: {e}", tmp_path.display()))?;
    let write_res = file.write_all(bytes).and_then(|()| file.flush());
    drop(file);
    if let Err(e) = write_res {
        let _ = fs::remove_file(&tmp_path);
        return Err(format!("Failed to write temp file {}: {e}", tmp_path.display()));
    }
    Ok(tmp_path)
}

pub(super) fn rename_with_retry<F>(
    tmp_path: &Path,
    dst_path: &Path,
    mut rename_fn: F,
) -> std::io::Result<()>
where
    F: FnMut(&Path, &Path) -> std::io::Result<()>,
{
    let mut attempt = 0;
    loop {
        match rename_fn(tmp_path, dst_path) {
            Ok(()) => return Ok(()),
            Err(err) if is_retryable_rename_error(&err) => {
                if let Some(&delay_ms) = ATOMIC_RENAME_RETRY_DELAYS_MS.get(attempt) {
                    std::thread::sleep(Duration::from_millis(delay_ms));
                    attempt += 1;
                    continue;
                }
                return Err(err);
            }
            Err(err) => return Err(err),
        }
    }
}

enum AtomicWriteStep {
    Done,
    RetryRename(PathBuf),
    Failed(String),
}

fn write_temp_and_try_rename(path: &Path, bytes: &[u8]) -> AtomicWriteStep {
    let tmp_path = match write_temp_sibling(path, bytes) {
        Ok(p) => p,
        Err(err) => return AtomicWriteStep::Failed(err),
    };
    match fs::rename(&tmp_path, path) {
        Ok(()) => AtomicWriteStep::Done,
        Err(err) if is_retryable_rename_error(&err) => AtomicWriteStep::RetryRename(tmp_path),
        Err(err) => {
            let _ = fs::remove_file(&tmp_path);
            AtomicWriteStep::Failed(format!("Failed to rename {} to {}: {err}", tmp_path.display(), path.display()))
        }
    }
}

pub(super) async fn finish_retryable_rename_async<F, Fut>(
    tmp_path: &Path,
    dst_path: &Path,
    mut rename_fn: F,
) -> std::io::Result<()>
where
    F: FnMut(PathBuf, PathBuf) -> Fut,
    Fut: std::future::Future<Output = std::io::Result<()>>,
{
    let mut last_err = None;
    for &delay_ms in &ATOMIC_RENAME_RETRY_DELAYS_MS {
        tokio::time::sleep(Duration::from_millis(delay_ms)).await;
        match rename_fn(tmp_path.to_path_buf(), dst_path.to_path_buf()).await {
            Ok(()) => return Ok(()),
            Err(err) if is_retryable_rename_error(&err) => last_err = Some(err),
            Err(err) => return Err(err),
        }
    }
    Err(last_err.unwrap_or_else(|| std::io::Error::other("Atomic rename retries exhausted")))
}

async fn run_atomic_write_step_async<F>(path: &Path, step_fn: F) -> Result<(), String>
where
    F: FnOnce(&Path) -> AtomicWriteStep + Send + 'static,
{
    let dst_path = path.to_path_buf();
    let first_dst = dst_path.clone();
    let step = tokio::task::spawn_blocking(move || step_fn(&first_dst))
        .await
        .map_err(|e| format!("Atomic write blocking task failed: {e}"))?;

    match step {
        AtomicWriteStep::Done => Ok(()),
        AtomicWriteStep::Failed(err) => Err(err),
        AtomicWriteStep::RetryRename(tmp_path) => {
            let rename_res =
                finish_retryable_rename_async(&tmp_path, &dst_path, |src, dst| async move {
                    tokio::task::spawn_blocking(move || fs::rename(&src, &dst))
                        .await
                        .map_err(|e| std::io::Error::other(format!("Rename task failed: {e}")))?
                })
                .await;
            if let Err(err) = rename_res {
                let cleanup_tmp = tmp_path.clone();
                let _ = tokio::task::spawn_blocking(move || fs::remove_file(&cleanup_tmp)).await;
                return Err(format!("Failed to rename {} to {}: {err}", tmp_path.display(), dst_path.display()));
            }
            Ok(())
        }
    }
}

/// Atomically writes `bytes` to `path` via a unique `.tmp` sibling file followed by `rename`,
/// retrying briefly on transient Windows access/sharing locks (`os error 5` / `32`).
///
/// Performs blocking I/O and `std::thread::sleep` on retry; async callers must use
/// [`atomic_write_async`] instead of calling this directly on Tokio worker threads.
pub fn atomic_write(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let tmp_path = write_temp_sibling(path, bytes)?;
    if let Err(e) = rename_with_retry(&tmp_path, path, |src, dst| fs::rename(src, dst)) {
        let _ = fs::remove_file(&tmp_path);
        return Err(format!("Failed to rename {} to {}: {e}", tmp_path.display(), path.display()));
    }
    Ok(())
}

/// Async counterpart to [`atomic_write`] using `tokio::task::spawn_blocking` and `tokio::time::sleep`.
pub async fn atomic_write_async<B: AsRef<[u8]> + Send + 'static>(
    path: &Path,
    bytes: B,
) -> Result<(), String> {
    run_atomic_write_step_async(path, move |dst| write_temp_and_try_rename(dst, bytes.as_ref()))
        .await
}

/// Runs a blocking payload producer and atomic write on Tokio's blocking pool in one hop,
/// using non-blocking `tokio::time::sleep` backoffs if Windows temporarily locks the target file.
pub(super) async fn atomic_write_with_producer_async<F>(path: &Path, produce: F) -> Result<(), String>
where
    F: FnOnce() -> Result<Vec<u8>, String> + Send + 'static,
{
    run_atomic_write_step_async(path, move |dst| match produce() {
        Ok(bytes) => write_temp_and_try_rename(dst, &bytes),
        Err(err) => AtomicWriteStep::Failed(err),
    })
    .await
}

/// Returns `true` when `modified` is at least `LAZY_TOUCH_MTIME_INTERVAL_SECS` (12h) older than `now`.
pub fn should_touch_mtime(modified: SystemTime, now: SystemTime) -> bool {
    now.duration_since(modified)
        .is_ok_and(|age| age.as_secs() >= LAZY_TOUCH_MTIME_INTERVAL_SECS)
}

pub(super) fn force_touch_mtime_at(path: &Path, now: SystemTime) {
    if let Ok(file) = fs::OpenOptions::new().write(true).open(path) {
        let _ = file.set_modified(now);
    }
}

/// Lazily updates the file's modification timestamp (`mtime`) at most once per 12h.
pub fn touch_mtime(path: &Path) {
    let Ok(meta) = fs::metadata(path) else {
        return;
    };
    let Ok(modified) = meta.modified() else {
        return;
    };
    let now = SystemTime::now();
    if should_touch_mtime(modified, now) {
        force_touch_mtime_at(path, now);
    }
}

#[cfg(test)]
pub(super) fn next_test_seq() -> u64 {
    TEMP_FILE_SEQ.fetch_add(1, Ordering::Relaxed)
}

#[cfg(test)]
#[path = "paths_tests.rs"]
mod tests;
