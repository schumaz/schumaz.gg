use std::collections::HashMap;
use std::future::Future;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use crate::lcu_connector::client::LcuConnection;
use crate::lcu_connector::endpoints::missions::{
    JADE_OBJECTIVES_ENDPOINT, LOL_OBJECTIVES_ENDPOINT, TFT_OBJECTIVES_ENDPOINT,
};
use crate::lcu_connector::missions_parser::{
    current_epoch_millis, extract_unread_missions_from_flat_list,
    extract_unread_missions_from_objectives, extract_unread_series_ids,
};
use crate::lcu_connector::missions_tracker::{
    auto_mark_tracker, filter_candidates_with_tracker, record_sent_with_tracker,
};

pub(crate) const AUTO_MARK_SWEEP_STEP_DELAYS_SECS: [u64; 13] =
    [0, 3, 3, 4, 5, 5, 5, 5, 5, 5, 5, 10, 10];

#[derive(Default, Debug, Clone, PartialEq, Eq)]
struct AutoMarkSweepSession {
    active: bool,
    generation: u64,
    swept_summoner_id: Option<u64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum SweepStartDecision {
    StartSweep(u64),
    RunImmediatePassOnly,
    Skip,
}

static AUTO_MARK_SWEEP_STATE: OnceLock<Mutex<AutoMarkSweepSession>> = OnceLock::new();
static AUTO_MARK_WS_DEBOUNCE_SEQ: AtomicU64 = AtomicU64::new(0);
static AUTO_MARK_EXEC_LOCK: OnceLock<tokio::sync::Mutex<()>> = OnceLock::new();

fn sweep_session() -> &'static Mutex<AutoMarkSweepSession> {
    AUTO_MARK_SWEEP_STATE.get_or_init(|| Mutex::new(AutoMarkSweepSession::default()))
}

fn auto_mark_exec_lock() -> &'static tokio::sync::Mutex<()> {
    AUTO_MARK_EXEC_LOCK.get_or_init(|| tokio::sync::Mutex::new(()))
}

fn reset_sweep_session_inner(state: &mut AutoMarkSweepSession) {
    state.active = false;
    state.swept_summoner_id = None;
    state.generation = state.generation.wrapping_add(1);
}

fn begin_sweep_for_summoner_inner(
    state: &mut AutoMarkSweepSession,
    summoner_id: u64,
) -> SweepStartDecision {
    if state.swept_summoner_id == Some(summoner_id) {
        return SweepStartDecision::Skip;
    }
    state.generation = state.generation.wrapping_add(1);
    state.active = true;
    state.swept_summoner_id = Some(summoner_id);
    SweepStartDecision::StartSweep(state.generation)
}

fn begin_sweep_for_settings_inner(
    state: &mut AutoMarkSweepSession,
    active_summoner_id: Option<u64>,
) -> SweepStartDecision {
    if state.active {
        return SweepStartDecision::RunImmediatePassOnly;
    }
    if state.swept_summoner_id.is_some() {
        return SweepStartDecision::Skip;
    }
    state.generation = state.generation.wrapping_add(1);
    state.active = true;
    state.swept_summoner_id = active_summoner_id;
    SweepStartDecision::StartSweep(state.generation)
}

fn should_continue_auto_mark_sweep(
    generation_matches: bool,
    enabled: bool,
    lcu_connected: bool,
    in_progress: bool,
) -> bool {
    generation_matches && enabled && lcu_connected && !in_progress
}

fn is_sweep_generation_current(expected_generation: u64) -> bool {
    sweep_session()
        .lock()
        .is_ok_and(|guard| guard.generation == expected_generation)
}

/// Resets the post-connection missions sweep session (called on disconnect, account switch,
/// or when toggling auto-mark from OFF to ON).
pub fn reset_auto_mark_sweep_session() {
    if let Ok(mut guard) = sweep_session().lock() {
        reset_sweep_session_inner(&mut guard);
    }
}

fn spawn_async_task<F>(future: F)
where
    F: Future<Output = ()> + Send + 'static,
{
    if let Ok(handle) = tokio::runtime::Handle::try_current() {
        handle.spawn(future);
    } else {
        tauri::async_runtime::spawn(future);
    }
}

impl LcuConnection {
    /// Collects all unread, active missions across LoL/TFT/Jade objectives, flat `/lol-missions/v1/missions`,
    /// and `/lol-missions/v1/series`, and marks them as read/viewed to clear the client notification counter completely.
    pub async fn mark_unread_missions_as_read(&self) -> Result<usize, String> {
        let now_ms = current_epoch_millis();

        let (lol_res, tft_res, jade_res, missions_res, series_res) = tokio::join!(
            self.get_objectives_for_endpoint(LOL_OBJECTIVES_ENDPOINT),
            self.get_objectives_for_endpoint(TFT_OBJECTIVES_ENDPOINT),
            self.get_objectives_for_endpoint(JADE_OBJECTIVES_ENDPOINT),
            self.get_missions(),
            self.get_mission_series(),
        );

        let mut combined_missions: Vec<(String, bool)> = Vec::new();
        let mut seen_mission_ids: HashMap<String, usize> = HashMap::new();

        let mut push_mission = |id: String, is_new: bool| {
            if let Some(&idx) = seen_mission_ids.get(&id) {
                if is_new {
                    combined_missions[idx].1 = true;
                }
            } else {
                let idx = combined_missions.len();
                seen_mission_ids.insert(id.clone(), idx);
                combined_missions.push((id, is_new));
            }
        };

        for obj_json in [lol_res, tft_res, jade_res].into_iter().flatten() {
            for (id, is_new) in extract_unread_missions_from_objectives(&obj_json, now_ms) {
                push_mission(id, is_new);
            }
        }

        if let Ok(missions_json) = missions_res {
            for (id, is_new) in extract_unread_missions_from_flat_list(&missions_json, now_ms) {
                push_mission(id, is_new);
            }
        }

        let series_candidates = series_res
            .map(|json| extract_unread_series_ids(&json, now_ms))
            .unwrap_or_default();

        if combined_missions.is_empty() && series_candidates.is_empty() {
            return Ok(0);
        }

        let now_instant = Instant::now();
        let (missions_to_send, series_to_send) = {
            let Ok(mut guard) = auto_mark_tracker().lock() else {
                return Ok(0);
            };
            filter_candidates_with_tracker(
                &mut guard,
                &combined_missions,
                &series_candidates,
                now_instant,
            )
        };

        if missions_to_send.is_empty() && series_to_send.is_empty() {
            return Ok(0);
        }

        let mission_ids: Vec<String> = missions_to_send.iter().map(|(id, _)| id.clone()).collect();
        self.mark_player_items_viewed(&mission_ids, &series_to_send)
            .await?;

        if let Ok(mut guard) = auto_mark_tracker().lock() {
            record_sent_with_tracker(
                &mut guard,
                &missions_to_send,
                &series_to_send,
                Instant::now(),
            );
        }

        Ok(mission_ids.len() + series_to_send.len())
    }
}

async fn run_auto_mark_once() {
    if !crate::lcu_injector::get_user_preferences().auto_mark_daily_missions_read
        || !crate::lcu_connector::is_lcu_connected()
    {
        return;
    }

    let _exec_guard = auto_mark_exec_lock().lock().await;
    if !crate::lcu_injector::get_user_preferences().auto_mark_daily_missions_read
        || !crate::lcu_connector::is_lcu_connected()
    {
        return;
    }

    let Ok(conn) = LcuConnection::connect_async().await else {
        return;
    };

    let _ = conn.mark_unread_missions_as_read().await;
}

/// Debounced trigger called by the LCU WebSocket listener whenever missions or objectives update.
pub fn schedule_debounced_auto_mark_missions() {
    if !crate::lcu_injector::get_user_preferences().auto_mark_daily_missions_read
        || !crate::lcu_connector::is_lcu_connected()
    {
        return;
    }

    let seq = AUTO_MARK_WS_DEBOUNCE_SEQ.fetch_add(1, Ordering::SeqCst) + 1;
    spawn_async_task(async move {
        tokio::time::sleep(Duration::from_millis(1200)).await;
        if AUTO_MARK_WS_DEBOUNCE_SEQ.load(Ordering::SeqCst) != seq {
            return;
        }
        run_auto_mark_once().await;
    });
}

fn spawn_auto_mark_sweep_task(sweep_gen: u64) {
    spawn_async_task(async move {
        struct ResetGuard(u64);
        impl Drop for ResetGuard {
            fn drop(&mut self) {
                if let Ok(mut guard) = sweep_session().lock()
                    && guard.generation == self.0
                {
                    guard.active = false;
                }
            }
        }
        let _guard = ResetGuard(sweep_gen);
        let mut conn_rx = crate::lcu_connector::subscribe_lcu_connection();
        let mut in_progress_rx = crate::ws_listener::subscribe_in_progress_phase();

        // Post-login/startup mission hydration in the League Client can take ~30+ seconds.
        // Sweep immediately and periodically across the first ~65s without spamming PUTs.
        for delay_secs in AUTO_MARK_SWEEP_STEP_DELAYS_SECS {
            if delay_secs > 0 {
                tokio::select! {
                    _ = tokio::time::sleep(Duration::from_secs(delay_secs)) => {}
                    changed = conn_rx.changed() => {
                        if changed.is_err() || !*conn_rx.borrow() {
                            return;
                        }
                    }
                    changed = in_progress_rx.changed() => {
                        if changed.is_ok() && *in_progress_rx.borrow() {
                            return;
                        }
                    }
                }
            }
            if !should_continue_auto_mark_sweep(
                is_sweep_generation_current(sweep_gen),
                crate::lcu_injector::get_user_preferences().auto_mark_daily_missions_read,
                *conn_rx.borrow_and_update(),
                *in_progress_rx.borrow_and_update(),
            ) {
                return;
            }
            run_auto_mark_once().await;
        }
    });
}

fn dispatch_sweep_decision(decision: SweepStartDecision) {
    match decision {
        SweepStartDecision::StartSweep(sweep_gen) => spawn_auto_mark_sweep_task(sweep_gen),
        SweepStartDecision::RunImmediatePassOnly => {
            spawn_async_task(async move {
                run_auto_mark_once().await;
            });
        }
        SweepStartDecision::Skip => {}
    }
}

/// Spawns a post-connection ~65s mission sweep once per connected `summoner_id` session,
/// preventing level-ups or profile icon updates from restarting the sweep.
pub fn spawn_auto_mark_daily_missions_for_summoner(summoner_id: u64) {
    if !crate::lcu_injector::get_user_preferences().auto_mark_daily_missions_read
        || !crate::lcu_connector::is_lcu_connected()
    {
        return;
    }

    let decision = sweep_session()
        .lock()
        .map(|mut guard| begin_sweep_for_summoner_inner(&mut guard, summoner_id))
        .unwrap_or(SweepStartDecision::Skip);
    dispatch_sweep_decision(decision);
}

/// Spawns a non-blocking post-connection sweep (~65s window) when triggered by Settings toggle,
/// skipping if disconnected or if the current LCU session already ran its sweep.
pub fn spawn_auto_mark_daily_missions_if_enabled() {
    if !crate::lcu_injector::get_user_preferences().auto_mark_daily_missions_read
        || !crate::lcu_connector::is_lcu_connected()
    {
        return;
    }

    let active_summoner_id = crate::lcu_connector::current_connected_summoner_id();
    let decision = sweep_session()
        .lock()
        .map(|mut guard| begin_sweep_for_settings_inner(&mut guard, active_summoner_id))
        .unwrap_or(SweepStartDecision::Skip);
    dispatch_sweep_decision(decision);
}

#[cfg(test)]
#[path = "missions_runner_tests.rs"]
mod tests;
