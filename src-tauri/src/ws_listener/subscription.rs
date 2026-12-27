use std::sync::Arc;
use std::sync::atomic::{AtomicI32, Ordering};
use std::time::Duration;
use tauri_specta::Event as SpectaEvent;
use tokio::sync::mpsc::UnboundedSender;

use super::actor::{LcuEventActorMsg, register_shared_actor_sender, run_lcu_event_actor};
use super::coordinator::ChampSelectCoordinator;
use super::gameflow::sync_gameflow_phase_before_champ_select_end;
use super::polling::resolve_next_poll_delay;
use super::reconcile_state::{
    ChampSelectSessionState, shared_active_queue_id, shared_coordinator,
    shared_last_gameflow_phase, shared_poll_lock, shared_reconcile_lock, shared_session_state,
    subscribe_in_progress_phase,
};
use super::ws_client::{
    LcuWsEvent, LcuWsHandle, WsSignalCallback, WsSubscriptionCallback, endpoint_to_json_api_topic,
};
use crate::{logging, models};

#[derive(Clone)]
pub(crate) struct WsListenerCtx {
    pub(crate) app_handle: tauri::AppHandle,
    pub(crate) active_queue_id: Arc<AtomicI32>,
    pub(crate) session_state: Arc<tokio::sync::Mutex<ChampSelectSessionState>>,
    pub(crate) reconcile_lock: Arc<tokio::sync::Mutex<()>>,
    pub(crate) coordinator: ChampSelectCoordinator,
    pub(crate) last_gameflow_phase: Arc<tokio::sync::Mutex<String>>,
    pub(crate) poll_lock: Arc<tokio::sync::Mutex<()>>,
}

impl WsListenerCtx {
    /// Builds a listener context backed by process-wide shared state so WS callbacks,
    /// fallback polling, and on-demand IPC bootstrap snapshots stay synchronized.
    pub(crate) fn for_app(app_handle: tauri::AppHandle) -> Self {
        Self {
            app_handle,
            active_queue_id: shared_active_queue_id(),
            session_state: shared_session_state(),
            reconcile_lock: shared_reconcile_lock(),
            coordinator: shared_coordinator(),
            last_gameflow_phase: shared_last_gameflow_phase(),
            poll_lock: shared_poll_lock(),
        }
    }
}

pub(super) async fn clear_active_session(ctx: &WsListenerCtx, emit_ended: bool) {
    ctx.coordinator.cancel_pending().await;
    ctx.coordinator.cancel_finalization_timer().await;
    crate::lcu_injector::clear_champion_selections();
    let had_session = {
        let mut state_guard = ctx.session_state.lock().await;
        let was_active = state_guard.last_payload.is_some();
        state_guard.reset_session();
        was_active
    };
    ctx.active_queue_id.store(0, Ordering::Relaxed);
    if emit_ended && had_session {
        logging::log_info("ws.champ_select", "event=champ_select_ended");
        sync_gameflow_phase_before_champ_select_end(&ctx.app_handle, &ctx.last_gameflow_phase)
            .await;
        let _ = models::ChampSelectEnded.emit(&ctx.app_handle);
    }
}

fn make_missions_signal_callback<F, G>(is_enabled: F, on_trigger: G) -> WsSignalCallback
where
    F: Fn() -> bool + Send + Sync + 'static,
    G: Fn() + Send + Sync + 'static,
{
    Arc::new(move || {
        if !is_enabled() {
            return;
        }
        on_trigger();
    })
}

fn build_ws_subscriptions(
    actor_tx: &UnboundedSender<LcuEventActorMsg>,
    missions_signal: WsSignalCallback,
) -> Vec<(String, WsSubscriptionCallback)> {
    let mut subscriptions: Vec<(String, WsSubscriptionCallback)> = Vec::with_capacity(9);

    let champ_tx = actor_tx.clone();
    subscriptions.push((
        endpoint_to_json_api_topic(crate::lcu_connector::CHAMP_SELECT_SESSION_ENDPOINT),
        WsSubscriptionCallback::Payload(Arc::new(move |event: LcuWsEvent| {
            let _ = champ_tx.send(LcuEventActorMsg::WsChampSelect {
                event_type: event.event_type,
                data: event.data,
            });
        })),
    ));

    let phase_tx = actor_tx.clone();
    subscriptions.push((
        endpoint_to_json_api_topic(crate::lcu_connector::GAMEFLOW_PHASE_ENDPOINT),
        WsSubscriptionCallback::Payload(Arc::new(move |event: LcuWsEvent| {
            if let serde_json::Value::String(raw_phase) = event.data {
                let trimmed = raw_phase.trim();
                if !trimmed.is_empty() {
                    let phase = if trimmed.len() == raw_phase.len() {
                        raw_phase
                    } else {
                        trimmed.to_string()
                    };
                    let _ = phase_tx.send(LcuEventActorMsg::WsGameflowPhase { phase });
                }
            }
        })),
    ));

    let lobby_tx = actor_tx.clone();
    subscriptions.push((
        endpoint_to_json_api_topic(crate::lcu_connector::LOBBY_ENDPOINT),
        WsSubscriptionCallback::Payload(Arc::new(move |event: LcuWsEvent| {
            let _ = lobby_tx.send(LcuEventActorMsg::WsLobby {
                event_type: event.event_type,
                data: event.data,
            });
        })),
    ));

    for endpoint in [
        crate::lcu_connector::OBJECTIVES_READY_ENDPOINT,
        crate::lcu_connector::LOL_OBJECTIVES_ENDPOINT,
        crate::lcu_connector::TFT_OBJECTIVES_ENDPOINT,
        crate::lcu_connector::JADE_OBJECTIVES_ENDPOINT,
        crate::lcu_connector::LOL_MISSIONS_ENDPOINT,
        crate::lcu_connector::LOL_MISSIONS_SERIES_ENDPOINT,
    ] {
        subscriptions.push((
            endpoint_to_json_api_topic(endpoint),
            WsSubscriptionCallback::Signal(Arc::clone(&missions_signal)),
        ));
    }

    subscriptions
}

pub(super) fn spawn_configured_ws(actor_tx: &UnboundedSender<LcuEventActorMsg>) -> LcuWsHandle {
    let rt_handle = tokio::runtime::Handle::try_current().ok();
    let missions_signal = make_missions_signal_callback(
        || crate::lcu_injector::get_user_preferences().auto_mark_daily_missions_read,
        move || {
            let _guard = rt_handle.as_ref().map(tokio::runtime::Handle::enter);
            crate::lcu_connector::schedule_debounced_auto_mark_missions();
        },
    );

    let subscriptions = build_ws_subscriptions(actor_tx, missions_signal);
    let ws = LcuWsHandle::spawn(subscriptions);
    logging::log_info("ws.listener", "event=ws_subscribed");
    ws
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum FallbackPollWaitOutcome {
    PollNow,
    RecomputeDelay,
    ReconnectImmediate,
    Stop,
}

async fn wait_for_fallback_poll_trigger(
    poll_interval: Duration,
    conn_rx: &mut tokio::sync::watch::Receiver<bool>,
    in_progress_rx: &mut tokio::sync::watch::Receiver<bool>,
) -> FallbackPollWaitOutcome {
    tokio::select! {
        _ = tokio::time::sleep(poll_interval) => FallbackPollWaitOutcome::PollNow,
        changed = conn_rx.changed() => {
            if changed.is_err() {
                FallbackPollWaitOutcome::Stop
            } else if *conn_rx.borrow_and_update() {
                FallbackPollWaitOutcome::ReconnectImmediate
            } else {
                FallbackPollWaitOutcome::RecomputeDelay
            }
        }
        changed = in_progress_rx.changed() => {
            if changed.is_err() {
                FallbackPollWaitOutcome::Stop
            } else if *in_progress_rx.borrow_and_update() {
                FallbackPollWaitOutcome::RecomputeDelay
            } else {
                FallbackPollWaitOutcome::PollNow
            }
        }
    }
}

async fn run_fallback_poll_loop(
    ctx: WsListenerCtx,
    actor_tx: UnboundedSender<LcuEventActorMsg>,
) {
    let mut conn_rx = crate::lcu_connector::subscribe_lcu_connection();
    let mut in_progress_rx = subscribe_in_progress_phase();
    let mut needs_immediate_poll = true;

    loop {
        if !*conn_rx.borrow() {
            needs_immediate_poll = true;
            let (done_tx, done_rx) = tokio::sync::oneshot::channel();
            if actor_tx
                .send(LcuEventActorMsg::LcuDisconnected { done: done_tx })
                .is_ok()
            {
                let _ = done_rx.await;
            } else {
                clear_active_session(&ctx, false).await;
                ctx.last_gameflow_phase.lock().await.clear();
                super::reconcile_state::set_in_progress_phase_active(false);
            }
            if conn_rx.changed().await.is_err() {
                break;
            }
            continue;
        }

        // Snapshot seen InProgress state before reading `last_gameflow_phase` so a concurrent
        // transition out of `InProgress` cannot be swallowed before entering `select!`.
        let _ = in_progress_rx.borrow_and_update();
        let current_phase = ctx.last_gameflow_phase.lock().await.clone();
        let has_active_session = ctx.session_state.lock().await.last_payload.is_some();

        if let Some(poll_interval) =
            resolve_next_poll_delay(needs_immediate_poll, &current_phase, has_active_session)
        {
            match wait_for_fallback_poll_trigger(poll_interval, &mut conn_rx, &mut in_progress_rx)
                .await
            {
                FallbackPollWaitOutcome::PollNow => {}
                FallbackPollWaitOutcome::RecomputeDelay => continue,
                FallbackPollWaitOutcome::ReconnectImmediate => {
                    needs_immediate_poll = true;
                    continue;
                }
                FallbackPollWaitOutcome::Stop => break,
            }
        } else {
            needs_immediate_poll = false;
        }

        if !*conn_rx.borrow() {
            continue;
        }

        let (done_tx, done_rx) = tokio::sync::oneshot::channel();
        if actor_tx
            .send(LcuEventActorMsg::FallbackPoll { done: done_tx })
            .is_ok()
        {
            let _ = done_rx.await;
        }
    }
}

/// Starts the WebSocket listener, sequential FIFO event actor, and adaptive fallback polling task.
pub async fn start_ws_listener(app_handle: tauri::AppHandle) {
    let ctx = WsListenerCtx::for_app(app_handle);
    let (actor_tx, actor_rx) = tokio::sync::mpsc::unbounded_channel();
    register_shared_actor_sender(actor_tx.clone());

    tokio::spawn(run_lcu_event_actor(ctx.clone(), actor_rx));
    tokio::spawn(run_fallback_poll_loop(ctx.clone(), actor_tx.clone()));

    let mut conn_rx = crate::lcu_connector::subscribe_lcu_connection();
    let mut active_ws: Option<LcuWsHandle> = None;

    loop {
        if !*conn_rx.borrow() {
            if let Some(ws) = active_ws.take() {
                ws.abort();
            }
            if conn_rx.changed().await.is_err() {
                break;
            }
            continue;
        }

        if active_ws.as_ref().is_none_or(LcuWsHandle::is_finished) {
            active_ws = Some(spawn_configured_ws(&actor_tx));
        }

        tokio::select! {
            changed = conn_rx.changed() => {
                if changed.is_err() {
                    if let Some(ws) = active_ws.take() {
                        ws.abort();
                    }
                    break;
                }
                if !*conn_rx.borrow_and_update()
                    && let Some(ws) = active_ws.take()
                {
                    ws.abort();
                }
            }
            _ = tokio::time::sleep(Duration::from_secs(5)) => {}
        }
    }
}

#[cfg(test)]
#[path = "subscription_tests.rs"]
mod tests;
