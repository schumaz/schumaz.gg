use std::sync::Arc;
use std::sync::atomic::{AtomicI32, Ordering};
use tauri_specta::Event as SpectaEvent;

use super::coordinator::ChampSelectCoordinator;
use super::extract::{
    ChampSelectedPayload, FINALIZATION_SAFETY_WINDOW_MS, FinalizationAction, QueueMode,
    WsSessionTransition, evaluate_finalization_window, extract_champ_select_timer,
    queue_supports_spells, should_emit_champ_select, should_request_lock_in_attention,
};
use super::gameflow::{log_champ_select_change, sync_gameflow_phase_before_champ_select_end};
use super::reconcile::{LiveLcuReconcileGateway, TauriReconcileEmitter, reconcile_final_session};
use super::reconcile_state::{
    ChampSelectSessionState, resolve_effective_build_position, resolve_effective_build_queue_id,
    selection_scope_changed,
};
use crate::lcu_injector::AppliedInjectionState;
use crate::{logging, models};

/// Returns `true` when `handle_session_transition` should skip spawning
/// `run_champ_select_build_and_inject` because `process_session_timer` will
/// immediately trigger finalization reconciliation for the same locked-in session.
pub fn should_defer_initial_inject_to_finalization(
    payload: &ChampSelectedPayload,
    session_json: &serde_json::Value,
) -> bool {
    let would_spawn = payload.locked_in || payload.queue_mode == QueueMode::PracticeTool;
    if !would_spawn {
        return false;
    }
    extract_champ_select_timer(session_json).is_some_and(|timer| {
        matches!(
            evaluate_finalization_window(&timer, FINALIZATION_SAFETY_WINDOW_MS),
            FinalizationAction::TriggerNow
        )
    })
}

pub(crate) async fn trigger_live_reconciliation(
    handle: &tauri::AppHandle,
    state_ref: &Arc<tokio::sync::Mutex<ChampSelectSessionState>>,
    reconcile_lock: &Arc<tokio::sync::Mutex<()>>,
    q_ref: &Arc<AtomicI32>,
    coordinator: &ChampSelectCoordinator,
) {
    let Ok(conn) = crate::lcu_connector::LcuConnection::connect_async().await else {
        return;
    };
    let gateway = LiveLcuReconcileGateway {
        handle: handle.clone(),
        conn: Arc::new(conn),
        coordinator: coordinator.clone(),
    };
    let emitter = TauriReconcileEmitter {
        handle: handle.clone(),
    };
    let prefs = crate::lcu_injector::get_user_preferences();
    let _ =
        reconcile_final_session(&gateway, &emitter, state_ref, reconcile_lock, q_ref, &prefs).await;
}

pub(crate) async fn process_session_timer(
    handle: &tauri::AppHandle,
    session_json: &serde_json::Value,
    state_ref: &Arc<tokio::sync::Mutex<ChampSelectSessionState>>,
    reconcile_lock: &Arc<tokio::sync::Mutex<()>>,
    q_ref: &Arc<AtomicI32>,
    coordinator: &ChampSelectCoordinator,
) {
    let Some(timer) = extract_champ_select_timer(session_json) else {
        coordinator.cancel_finalization_timer().await;
        return;
    };

    match evaluate_finalization_window(&timer, FINALIZATION_SAFETY_WINDOW_MS) {
        FinalizationAction::TriggerNow => {
            coordinator.cancel_finalization_timer().await;
            let h = handle.clone();
            let s_ref = Arc::clone(state_ref);
            let r_lock = Arc::clone(reconcile_lock);
            let q = Arc::clone(q_ref);
            let coord = coordinator.clone();
            tokio::spawn(async move {
                trigger_live_reconciliation(&h, &s_ref, &r_lock, &q, &coord).await;
            });
        }
        FinalizationAction::ScheduleAfter(delay) => {
            let h = handle.clone();
            let s_ref = Arc::clone(state_ref);
            let r_lock = Arc::clone(reconcile_lock);
            let q = Arc::clone(q_ref);
            let coord = coordinator.clone();
            coordinator
                .schedule_finalization_timer(delay, move || async move {
                    trigger_live_reconciliation(&h, &s_ref, &r_lock, &q, &coord).await;
                })
                .await;
        }
        FinalizationAction::NotApplicable => {
            coordinator.cancel_finalization_timer().await;
            let mut guard = state_ref.lock().await;
            guard.reconciled_champion_id = None;
        }
    }
}

/// Returns `true` when transitioning from `prev` to `next` changes the active build scope
/// (champion, effective build queue, or effective assigned lane/position) and must
/// invalidate pending tasks and manual champion selections.
pub(crate) fn should_invalidate_selection_scope(
    prev: Option<&ChampSelectedPayload>,
    next: &ChampSelectedPayload,
) -> bool {
    prev.is_some_and(|prev_payload| selection_scope_changed(prev_payload, next))
}

/// Returns `true` when an automatic Champ Select build/injection task still targets the
/// active non-lobby session and has not been superseded by finalization reconciliation.
pub(crate) fn can_proceed_initial_injection(
    state: &ChampSelectSessionState,
    champion_id: i32,
    build_queue_id: i32,
) -> bool {
    state.reconciled_champion_id != Some(champion_id)
        && state.last_payload.as_ref().is_some_and(|payload| {
            !payload.is_lobby_preselect
                && payload.champion_id == champion_id
                && resolve_effective_build_queue_id(payload) == build_queue_id
        })
}

async fn run_champ_select_build_and_inject(
    handle: tauri::AppHandle,
    state_ref: Arc<tokio::sync::Mutex<ChampSelectSessionState>>,
    payload: ChampSelectedPayload,
    my_seq: u64,
    seq_guard: ChampSelectCoordinator,
) {
    let conn_opt = crate::lcu_connector::LcuConnection::connect_async()
        .await
        .ok()
        .map(Arc::new);
    let Some(conn) = conn_opt else {
        return;
    };

    let champ_id = payload.champion_id;
    let q_id = resolve_effective_build_queue_id(&payload);
    let assigned_pos = resolve_effective_build_position(&payload, q_id);
    let supports_spells = queue_supports_spells(q_id);
    let http_client = crate::build_provider::shared_http_client();
    let (fast_tx, fast_rx) =
        tokio::sync::oneshot::channel::<crate::build_provider::FastSpellRecommendation>();

    let summoner_conn = Arc::clone(&conn);
    let summoner_fut = async move { summoner_conn.resolve_current_summoner_id().await.ok() };

    let spell_conn = Arc::clone(&conn);
    let spell_seq_guard = seq_guard.clone();
    let spell_state_ref = Arc::clone(&state_ref);
    let fast_spell_fut = async move {
        if !supports_spells {
            return false;
        }
        let Ok(fast) = fast_rx.await else {
            return false;
        };
        if !spell_seq_guard.is_current(my_seq) {
            return false;
        }
        let prefs = crate::lcu_injector::get_user_preferences();
        if !prefs.auto_inject_spells {
            return false;
        }
        let _spell_inject_guard = spell_seq_guard.lock_injection().await;
        if !spell_seq_guard.is_current(my_seq) {
            return false;
        }
        {
            let guard = spell_state_ref.lock().await;
            if !can_proceed_initial_injection(&guard, champ_id, q_id) {
                return false;
            }
        }
        crate::lcu_injector::inject_spells_pair_for_queue(
            &spell_conn,
            fast.champion_id,
            Some(q_id),
            fast.spell1_id,
            fast.spell2_id,
            fast.is_jungle,
            prefs.flash_key,
        )
        .await
        .is_ok()
    };

    let build_query = crate::build_provider::BuildQuery::new(champ_id, q_id)
        .with_filters(assigned_pos.as_deref(), None, None, None);
    let build_fut = crate::build_provider::resolve_recommended_build_with_query(
        http_client,
        &build_query,
        if supports_spells { Some(fast_tx) } else { None },
    );

    let (summoner_id_opt, spells_already_injected, build_res) =
        tokio::join!(summoner_fut, fast_spell_fut, build_fut);

    let inject_guard = seq_guard.lock_injection().await;
    if !seq_guard.is_current(my_seq) {
        return;
    }

    let Ok(build) = build_res else {
        return;
    };

    let can_proceed = {
        let mut guard = state_ref.lock().await;
        if seq_guard.is_current(my_seq) && can_proceed_initial_injection(&guard, champ_id, q_id) {
            guard.last_build = Some(build.clone());
            true
        } else {
            false
        }
    };
    if !can_proceed {
        return;
    }

    let _ = models::RecommendedBuild(build.clone()).emit(&handle);

    let Some(summoner_id) = summoner_id_opt else {
        return;
    };

    if !seq_guard.is_current(my_seq) {
        return;
    }

    let report = crate::lcu_injector::inject_champion_build_with_options_for_queue(
        &conn,
        summoner_id,
        Some(q_id),
        &build,
        spells_already_injected,
    )
    .await;

    let recorded = if seq_guard.is_current(my_seq) {
        let applied = AppliedInjectionState::from_report(q_id, &build, &report);
        let mut guard = state_ref.lock().await;
        if seq_guard.is_current(my_seq) && can_proceed_initial_injection(&guard, champ_id, q_id) {
            guard.record_build_and_applied(build.clone(), applied);
            true
        } else {
            false
        }
    } else {
        false
    };
    drop(inject_guard);

    if recorded {
        let _ = models::BuildInjected(report).emit(&handle);
    }
}

/// Dispatches session state changes and triggers automated build injection when applicable.
pub(crate) async fn handle_session_transition(
    handle: &tauri::AppHandle,
    transition: WsSessionTransition,
    state_ref: &Arc<tokio::sync::Mutex<ChampSelectSessionState>>,
    q_ref: &Arc<AtomicI32>,
    coordinator: &ChampSelectCoordinator,
    phase_state: &Arc<tokio::sync::Mutex<String>>,
    defer_initial_inject: bool,
) {
    match transition {
        WsSessionTransition::Active(payload) => {
            let (should_spawn, should_notify_lock) = {
                let mut state_guard = state_ref.lock().await;
                let current_opt = Some(payload.clone());
                if should_emit_champ_select(&state_guard.last_payload, &current_opt) {
                    log_champ_select_change(state_guard.last_payload.as_ref(), &payload);
                    let notify_lock = should_request_lock_in_attention(
                        state_guard.last_payload.as_ref(),
                        &payload,
                    );
                    if should_invalidate_selection_scope(state_guard.last_payload.as_ref(), &payload) {
                        crate::lcu_injector::clear_champion_selections();
                        coordinator.cancel_pending().await;
                    }
                    let _ = models::ChampSelected(payload.clone()).emit(handle);
                    state_guard.record_processed(payload.clone());
                    (
                        !defer_initial_inject
                            && (payload.locked_in || payload.queue_mode == QueueMode::PracticeTool),
                        notify_lock,
                    )
                } else {
                    (false, false)
                }
            };

            if should_notify_lock {
                crate::request_taskbar_attention(handle);
            }

            if should_spawn {
                let handle_for_inject = handle.clone();
                let state_for_inject = Arc::clone(state_ref);
                coordinator
                    .spawn_latest(move |my_seq, seq_guard| {
                        run_champ_select_build_and_inject(
                            handle_for_inject,
                            state_for_inject,
                            payload,
                            my_seq,
                            seq_guard,
                        )
                    })
                    .await;
            }
        }
        WsSessionTransition::Ended => {
            coordinator.cancel_pending().await;
            coordinator.cancel_finalization_timer().await;
            crate::lcu_injector::clear_champion_selections();
            let had_session = {
                let mut state_guard = state_ref.lock().await;
                let was_active = state_guard.last_payload.is_some();
                state_guard.reset_session();
                was_active
            };
            q_ref.store(0, Ordering::Relaxed);
            if had_session {
                logging::log_info("ws.champ_select", "event=champ_select_ended");
                sync_gameflow_phase_before_champ_select_end(handle, phase_state).await;
                let _ = models::ChampSelectEnded.emit(handle);
            }
        }
        WsSessionTransition::NoChampionSelected => {}
    }
}

#[cfg(test)]
#[path = "session_handler_tests.rs"]
mod tests;
