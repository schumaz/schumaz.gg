use std::ffi::OsStr;
use std::fs;
use std::path::PathBuf;
use std::sync::Arc;

use sysinfo::System;

use super::*;

fn temp_test_dir(tag: &str) -> PathBuf {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let dir = std::env::temp_dir().join(format!(
        "schumazgg_discovery_live_{tag}_{}_{nanos}",
        std::process::id()
    ));
    let _ = fs::create_dir_all(&dir);
    dir
}

#[test]
fn test_process_matchers_never_match_game_process() {
    assert!(is_client_ux_process_name(OsStr::new(CLIENT_PROCESS_NAME)));
    assert!(!is_client_ux_process_name(OsStr::new(
        LOCKFILE_OWNER_PROCESS_NAME
    )));
    assert!(!is_client_ux_process_name(OsStr::new(
        "League of Legends.exe"
    )));
    assert!(!is_client_ux_process_name(OsStr::new(
        "League of Legends"
    )));

    assert!(is_valid_lockfile_pid_process(OsStr::new(
        LOCKFILE_OWNER_PROCESS_NAME
    )));
    assert!(is_valid_lockfile_pid_process(OsStr::new(
        CLIENT_PROCESS_NAME
    )));
    assert!(!is_valid_lockfile_pid_process(OsStr::new(
        "League of Legends.exe"
    )));
    assert!(!is_valid_lockfile_pid_process(OsStr::new(
        "League of Legends"
    )));
    assert!(!is_valid_lockfile_pid_process(OsStr::new("notepad.exe")));
}

#[test]
fn test_try_discover_from_lockfile_rejects_dead_and_foreign_pids() {
    let root = temp_test_dir("stale_pid");
    let lf_path = root.join("lockfile");
    let mut system = System::new();

    // Dead / nonexistent PID
    fs::write(&lf_path, "LeagueClient:999999999:54321:secretTok:https").unwrap();
    assert!(try_discover_from_lockfile_path(&mut system, &lf_path).is_none());

    // Live PID belonging to this test process (must be rejected because it is not LeagueClient)
    let self_pid = std::process::id();
    fs::write(
        &lf_path,
        format!("LeagueClient:{self_pid}:54321:secretTok:https"),
    )
    .unwrap();
    assert!(try_discover_from_lockfile_path(&mut system, &lf_path).is_none());

    let _ = fs::remove_dir_all(&root);
}

#[test]
fn test_lcu_tls_client_config_loads_embedded_riot_ca() {
    let config = lcu_tls_client_config().expect("Embedded Riot Games CA PEM should load cleanly");
    assert!(Arc::strong_count(&config) >= 1);
}

fn sample_credentials(port: u16) -> LcuCredentials {
    LcuCredentials {
        addr: SocketAddrV4::new(std::net::Ipv4Addr::LOCALHOST, port),
        auth_header: HeaderValue::from_static("Basic cmlvdDp0b2tlbg=="),
    }
}

#[tokio::test(flavor = "current_thread")]
async fn test_resolve_async_cache_hit_skips_blocking_discovery() {
    let expected = sample_credentials(51234);
    let cache = RwLock::new(Some(expected.clone()));
    let called = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let called_flag = Arc::clone(&called);

    let resolved = resolve_cached_or_discover_async_with(&cache, move || {
        called_flag.store(true, std::sync::atomic::Ordering::SeqCst);
        Err("discover must not run on cache hit".to_string())
    })
    .await
    .expect("cache hit should succeed without invoking discovery");

    assert_eq!(resolved, expected);
    assert!(!called.load(std::sync::atomic::Ordering::SeqCst));
}

#[tokio::test(flavor = "current_thread")]
async fn test_resolve_async_cache_miss_offloads_discovery_to_blocking_thread() {
    let expected = sample_credentials(52345);
    let cache = RwLock::new(None);
    let caller_thread = std::thread::current().id();
    let worker_thread = Arc::new(Mutex::new(None));
    let worker_thread_slot = Arc::clone(&worker_thread);
    let discovered = expected.clone();

    let resolved = resolve_cached_or_discover_async_with(&cache, move || {
        if let Ok(mut guard) = worker_thread_slot.lock() {
            *guard = Some(std::thread::current().id());
        }
        Ok(discovered)
    })
    .await
    .expect("cache miss should return discovered credentials");

    assert_eq!(resolved, expected);
    let ran_on = worker_thread
        .lock()
        .ok()
        .and_then(|guard| *guard)
        .expect("discovery closure should have executed");
    assert_ne!(
        ran_on, caller_thread,
        "discovery must run on a Tokio blocking pool thread, not the async worker thread"
    );
}

#[tokio::test(flavor = "current_thread")]
async fn test_resolve_async_cache_miss_propagates_discovery_error() {
    let cache = RwLock::new(None);

    let err = resolve_cached_or_discover_async_with(&cache, || {
        Err("LCU process is not running".to_string())
    })
    .await
    .expect_err("discovery failure should propagate as Err");

    assert_eq!(err, "LCU process is not running");
}
