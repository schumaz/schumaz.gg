use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{OnceLock, RwLock};
use std::time::Duration;
use tauri_specta::Event;
use tokio::sync::watch;

use crate::lcu_connector::client::LcuConnection;
use crate::lcu_connector::discovery::invalidate_lcu_credentials;
use crate::lcu_connector::missions_runner::{
    reset_auto_mark_sweep_session, spawn_auto_mark_daily_missions_for_summoner,
};
use crate::lcu_connector::missions_tracker::reset_auto_mark_session_state;
use crate::logging;
use crate::models::{LcuStatus, SummonerInfo};

pub const CONNECTED_POLL_INTERVAL_SECS: u64 = 3;
pub const IN_PROGRESS_POLL_INTERVAL_SECS: u64 = 20;

struct LcuConnectionSignal {
    connected: AtomicBool,
    summoner_id: AtomicU64,
    identity: RwLock<Option<(u64, Option<String>)>>,
    tx: watch::Sender<bool>,
}

static LCU_CONNECTION_SIGNAL: OnceLock<LcuConnectionSignal> = OnceLock::new();

fn connection_signal() -> &'static LcuConnectionSignal {
    LCU_CONNECTION_SIGNAL.get_or_init(|| {
        let (tx, _rx) = watch::channel(false);
        LcuConnectionSignal {
            connected: AtomicBool::new(false),
            summoner_id: AtomicU64::new(0),
            identity: RwLock::new(None),
            tx,
        }
    })
}

/// Returns true when the LCU monitor has confirmed an active authenticated League Client session.
pub fn is_lcu_connected() -> bool {
    connection_signal().connected.load(Ordering::Acquire)
}

/// Returns the currently connected `summoner_id` observed by the LCU monitor, if any.
pub fn current_connected_summoner_id() -> Option<u64> {
    let id = connection_signal().summoner_id.load(Ordering::Acquire);
    (id != 0).then_some(id)
}

/// Returns the currently connected `(summoner_id, puuid)` pair observed by the LCU monitor, if any.
pub fn current_connected_summoner_identity() -> Option<(u64, Option<String>)> {
    connection_signal()
        .identity
        .read()
        .ok()
        .and_then(|guard| guard.clone())
        .filter(|(id, _)| *id != 0)
}

/// Subscribes to real-time LCU connection state changes published by `start_lcu_monitor`.
pub fn subscribe_lcu_connection() -> watch::Receiver<bool> {
    connection_signal().tx.subscribe()
}

pub(crate) fn set_lcu_connected(connected: bool) {
    let signal = connection_signal();
    if !connected {
        signal.summoner_id.store(0, Ordering::Release);
        if let Ok(mut guard) = signal.identity.write() {
            *guard = None;
        }
    }
    let prev = signal.connected.swap(connected, Ordering::SeqCst);
    if prev != connected {
        let _ = signal.tx.send(connected);
    }
}

fn set_connected_summoner_identity(summoner_id: u64, puuid: Option<String>) {
    let signal = connection_signal();
    signal.summoner_id.store(summoner_id, Ordering::Release);
    let next = (summoner_id != 0).then_some((summoner_id, puuid));
    if signal
        .identity
        .read()
        .ok()
        .is_some_and(|current| *current == next)
    {
        return;
    }
    if let Ok(mut guard) = signal.identity.write() {
        *guard = next;
    }
}

/// Calculates the reconnection backoff duration in seconds.
/// Starts at 2s and caps at 10s to conserve CPU while remaining responsive.
pub fn calculate_backoff_secs(attempt: u32) -> u64 {
    let base = 2u64;
    let max_secs = 10u64;
    let delay = base.saturating_mul(1u64 << attempt.min(3));
    delay.min(max_secs)
}

/// Returns the connected LCU liveness polling interval: 20s during `InProgress`, 3s otherwise.
pub fn connected_poll_interval(in_progress: bool) -> Duration {
    let secs = if in_progress {
        IN_PROGRESS_POLL_INTERVAL_SECS
    } else {
        CONNECTED_POLL_INTERVAL_SECS
    };
    Duration::from_secs(secs)
}

/// Determines whether an event should be emitted to the frontend based on status transitions.
pub fn should_emit_status_change(prev: &LcuStatus, current: &LcuStatus) -> bool {
    prev != current
}

/// Returns true only on initial/reconnected sessions or `summoner_id` switches,
/// preventing level-ups or profile icon changes from resetting the 65s missions sweep.
pub fn should_restart_missions_sweep(prev: &LcuStatus, current: &LcuStatus) -> bool {
    match (prev, current) {
        (LcuStatus::Disconnected, LcuStatus::Connected(_)) => true,
        (LcuStatus::Connected(prev_s), LcuStatus::Connected(curr_s)) => {
            prev_s.summoner_id != curr_s.summoner_id
        }
        _ => false,
    }
}

/// Returns the expected `summoner_id` when `InProgress` polling can use the lightweight
/// `summoner_id`-only liveness check instead of parsing full `SummonerInfo`.
pub fn should_use_lightweight_summoner_id_probe(
    status: &LcuStatus,
    in_progress: bool,
) -> Option<u64> {
    if !in_progress {
        return None;
    }
    match status {
        LcuStatus::Connected(summoner) if summoner.summoner_id != 0 => Some(summoner.summoner_id),
        _ => None,
    }
}

type SummonerWithPuuid = (SummonerInfo, Option<String>);

enum MonitorPollOutcome {
    Connected,
    Disconnected(Duration),
}

fn handle_lcu_disconnect(
    app_handle: &tauri::AppHandle,
    current_status: &mut LcuStatus,
    reconnect_attempt: &mut u32,
    reason: &str,
) -> Duration {
    set_lcu_connected(false);
    invalidate_lcu_credentials();
    let new_status = LcuStatus::Disconnected;
    if should_emit_status_change(current_status, &new_status) {
        logging::log_info("lcu.monitor", format!("event=disconnected reason={reason}"));
        let _ = crate::models::LcuDisconnected.emit(app_handle);
        *current_status = new_status;
        reset_auto_mark_session_state();
        reset_auto_mark_sweep_session();
    }
    let delay = calculate_backoff_secs(*reconnect_attempt);
    *reconnect_attempt = reconnect_attempt.saturating_add(1);
    Duration::from_secs(delay)
}

/// Background task that continuously monitors LCU availability and notifies the UI.
pub async fn start_lcu_monitor(app_handle: tauri::AppHandle) {
    let mut current_status = LcuStatus::Disconnected;
    let mut reconnect_attempt: u32 = 0;
    let mut in_progress_rx = crate::ws_listener::subscribe_in_progress_phase();

    loop {
        let outcome = match LcuConnection::connect_async().await {
            Ok(conn) => {
                let in_progress = *in_progress_rx.borrow_and_update();
                let mut probe_result: Option<Result<Option<SummonerWithPuuid>, String>> = None;

                if let Some(expected_id) =
                    should_use_lightweight_summoner_id_probe(&current_status, in_progress)
                {
                    match conn.get_current_summoner_id().await {
                        Ok(id) if id == expected_id => {
                            // Same summoner_id during InProgress: confirm liveness without full
                            // payload diffing or touching the missions sweep.
                            probe_result = Some(Ok(None));
                        }
                        Ok(_) => {
                            // Account changed while InProgress; fall through to fetch full summoner.
                        }
                        Err(err) => {
                            probe_result = Some(Err(err));
                        }
                    }
                }

                let resolved = match probe_result {
                    Some(res) => res,
                    None => conn.get_current_summoner_with_puuid().await.map(Some),
                };

                match resolved {
                    Ok(Some((summoner, puuid))) => {
                        let new_status = LcuStatus::Connected(summoner.clone());
                        set_connected_summoner_identity(summoner.summoner_id, puuid);
                        set_lcu_connected(true);
                        if should_emit_status_change(&current_status, &new_status) {
                            let restart_missions =
                                should_restart_missions_sweep(&current_status, &new_status);
                            if matches!(current_status, LcuStatus::Disconnected) {
                                logging::log_info("lcu.monitor", "event=connected");
                            } else {
                                logging::log_info("lcu.monitor", "event=session_updated");
                            }
                            let _ = crate::models::LcuConnected(summoner.clone()).emit(&app_handle);
                            current_status = new_status;
                            if restart_missions {
                                reset_auto_mark_session_state();
                                reset_auto_mark_sweep_session();
                                spawn_auto_mark_daily_missions_for_summoner(summoner.summoner_id);
                            }
                        }
                        reconnect_attempt = 0;
                        MonitorPollOutcome::Connected
                    }
                    Ok(None) => {
                        set_lcu_connected(true);
                        reconnect_attempt = 0;
                        MonitorPollOutcome::Connected
                    }
                    Err(_) => MonitorPollOutcome::Disconnected(handle_lcu_disconnect(
                        &app_handle,
                        &mut current_status,
                        &mut reconnect_attempt,
                        "summoner_unavailable",
                    )),
                }
            }
            Err(_) => MonitorPollOutcome::Disconnected(handle_lcu_disconnect(
                &app_handle,
                &mut current_status,
                &mut reconnect_attempt,
                "client_unavailable",
            )),
        };

        match outcome {
            MonitorPollOutcome::Connected => {
                let in_progress = *in_progress_rx.borrow_and_update();
                let poll_delay = connected_poll_interval(in_progress);
                if in_progress {
                    tokio::select! {
                        _ = tokio::time::sleep(poll_delay) => {}
                        _ = in_progress_rx.changed() => {}
                    }
                } else {
                    tokio::time::sleep(poll_delay).await;
                }
            }
            MonitorPollOutcome::Disconnected(delay) => {
                tokio::time::sleep(delay).await;
            }
        }
    }
}

#[cfg(test)]
#[path = "monitor_tests.rs"]
mod tests;
