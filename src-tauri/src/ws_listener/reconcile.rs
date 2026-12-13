use std::future::Future;
use std::sync::Arc;
use std::sync::atomic::{AtomicI32, Ordering};
use tauri_specta::Event as SpectaEvent;

use super::coordinator::ChampSelectCoordinator;
use super::extract::{
    ChampSelectedPayload, QueueMode, WsSessionTransition, evaluate_ws_event,
    should_request_lock_in_attention,
};
use super::reconcile_state::{
    ChampSelectSessionState, ReconciliationDecision, build_matches_payload,
    evaluate_reconciliation_decision, resolve_effective_build_position,
    resolve_effective_build_queue_id, selection_scope_changed_for_queue,
};
use crate::build_provider::ChampionBuild;
use crate::lcu_injector::{AppliedInjectionState, InjectionReport, UserPreferences};
use crate::models::{self, ChampSelectReconciledPayload};

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FinalReconcileOutcome {
    SessionEnded,
    SkippedNoLockedChampion,
    AlreadyReconciled,
    Reconciled {
        champion_id: i32,
        champion_diverged: bool,
        cleared_selections: bool,
    },
}

/// Gateway abstraction for querying LCU and applying safety re-injection (mockable in tests).
pub trait FinalReconcileGateway: Send + Sync {
    fn get_champ_select_session(&self) -> impl Future<Output = Result<Option<serde_json::Value>, String>> + Send;
    fn get_current_queue_id(&self) -> impl Future<Output = Result<i32, String>> + Send;
    fn cached_summoner_id(&self) -> Option<u64> { None }
    fn get_summoner_id(&self) -> impl Future<Output = Result<u64, String>> + Send;
    fn fetch_build(
        &self,
        champion_id: i32,
        queue_id: i32,
        assigned_position: Option<&str>,
    ) -> impl Future<Output = Result<ChampionBuild, String>> + Send;
    /// Acquires the shared injection lock so post-lock re-evaluation, injection, and commit stay atomic.
    fn lock_injection(&self) -> impl Future<Output = Option<tokio::sync::OwnedMutexGuard<()>>> + Send {
        async { None }
    }
    /// Performs safety re-injection; callers must hold the guard returned by `lock_injection`.
    fn safety_reinject(
        &self,
        summoner_id: u64,
        queue_id: i32,
        build: &ChampionBuild,
        skip_runes: bool,
    ) -> impl Future<Output = (InjectionReport, AppliedInjectionState)> + Send;
    fn clear_selections(&self);
    fn cancel_pending_tasks(&self) -> impl Future<Output = ()> + Send;
}

/// Event emitter abstraction for decoupling Tauri IPC emission from unit tests.
pub trait ReconcileEventEmitter: Send + Sync {
    fn emit_champ_selected(&self, payload: ChampSelectedPayload);
    fn emit_recommended_build(&self, build: ChampionBuild);
    fn emit_champ_select_reconciled(&self, payload: ChampSelectReconciledPayload);
    fn emit_build_injected(&self, report: InjectionReport);
    fn emit_champ_select_ended(&self);
    fn request_lock_in_attention(&self);
}

pub struct TauriReconcileEmitter {
    pub handle: tauri::AppHandle,
}

impl ReconcileEventEmitter for TauriReconcileEmitter {
    fn emit_champ_selected(&self, payload: ChampSelectedPayload) { let _ = models::ChampSelected(payload).emit(&self.handle); }
    fn emit_recommended_build(&self, build: ChampionBuild) { let _ = models::RecommendedBuild(build).emit(&self.handle); }
    fn emit_champ_select_reconciled(&self, payload: ChampSelectReconciledPayload) { let _ = models::ChampSelectReconciled(payload).emit(&self.handle); }
    fn emit_build_injected(&self, report: InjectionReport) { let _ = models::BuildInjected(report).emit(&self.handle); }
    fn emit_champ_select_ended(&self) { let _ = models::ChampSelectEnded.emit(&self.handle); }
    fn request_lock_in_attention(&self) { crate::request_taskbar_attention(&self.handle); }
}

pub struct LiveLcuReconcileGateway {
    pub conn: Arc<crate::lcu_connector::LcuConnection>,
    pub coordinator: ChampSelectCoordinator,
}

impl FinalReconcileGateway for LiveLcuReconcileGateway {
    async fn get_champ_select_session(&self) -> Result<Option<serde_json::Value>, String> { self.conn.get_champ_select_session().await }
    async fn get_current_queue_id(&self) -> Result<i32, String> { self.conn.get_current_queue_id().await }
    fn cached_summoner_id(&self) -> Option<u64> { crate::lcu_connector::current_connected_summoner_id() }
    async fn get_summoner_id(&self) -> Result<u64, String> { self.conn.resolve_current_summoner_id().await }
    async fn fetch_build(&self, champion_id: i32, queue_id: i32, assigned_position: Option<&str>) -> Result<ChampionBuild, String> {
        let http_client = crate::build_provider::shared_http_client();
        crate::build_provider::get_recommended_build_with_filters(
            http_client, champion_id, queue_id, assigned_position, None, None, None,
        )
        .await
    }
    async fn lock_injection(&self) -> Option<tokio::sync::OwnedMutexGuard<()>> { Some(self.coordinator.lock_injection_owned().await) }
    async fn safety_reinject(
        &self, summoner_id: u64, queue_id: i32, build: &ChampionBuild, skip_runes: bool,
    ) -> (InjectionReport, AppliedInjectionState) {
        crate::lcu_injector::safety_reinject_build_with_options(&self.conn, summoner_id, queue_id, build, skip_runes).await
    }
    fn clear_selections(&self) { crate::lcu_injector::clear_champion_selections(); }
    async fn cancel_pending_tasks(&self) { self.coordinator.cancel_pending().await; }
}

fn needs_lcu_injection(prefs: &UserPreferences, build: &ChampionBuild, skip_runes: bool) -> bool {
    (!skip_runes && prefs.auto_inject_runes && build.supports_runes)
        || (prefs.auto_inject_spells && build.supports_spells)
        || prefs.auto_inject_items
}

async fn prefetch_summoner_id<G: FinalReconcileGateway>(
    gateway: &G,
    should_fetch: bool,
) -> Option<Result<u64, String>> {
    if let Some(id) = gateway.cached_summoner_id() {
        Some(Ok(id))
    } else if should_fetch {
        Some(gateway.get_summoner_id().await)
    } else {
        None
    }
}

/// Re-queries `/lol-champ-select/v1/session` near the end of FINALIZATION, reconciles any
/// backend/UI champion divergence, and performs a safety re-injection before game load.
pub async fn reconcile_final_session<G, E>(
    gateway: &G,
    emitter: &E,
    state_ref: &Arc<tokio::sync::Mutex<ChampSelectSessionState>>,
    reconcile_lock: &Arc<tokio::sync::Mutex<()>>,
    q_ref: &Arc<AtomicI32>,
    prefs: &UserPreferences,
) -> Result<FinalReconcileOutcome, String>
where
    G: FinalReconcileGateway,
    E: ReconcileEventEmitter,
{
    let _reconcile_guard = reconcile_lock.lock().await;

    let session_opt = gateway.get_champ_select_session().await?;
    let Some(session_json) = session_opt else {
        gateway.cancel_pending_tasks().await;
        gateway.clear_selections();
        let had_session = {
            let mut guard = state_ref.lock().await;
            let was_active = guard.last_payload.is_some();
            guard.reset_session();
            was_active
        };
        if had_session {
            emitter.emit_champ_select_ended();
        }
        q_ref.store(0, Ordering::Relaxed);
        return Ok(FinalReconcileOutcome::SessionEnded);
    };

    let mut current_q = q_ref.load(Ordering::Relaxed);
    if current_q == 0
        && let Ok(fetched_q) = gateway.get_current_queue_id().await
    {
        q_ref.store(fetched_q, Ordering::Relaxed);
        current_q = fetched_q;
    }

    let WsSessionTransition::Active(actual) = evaluate_ws_event("Update", &session_json, current_q)
    else {
        return Ok(FinalReconcileOutcome::SkippedNoLockedChampion);
    };

    if !actual.locked_in && actual.queue_mode != QueueMode::PracticeTool {
        return Ok(FinalReconcileOutcome::SkippedNoLockedChampion);
    }

    let build_q_id = resolve_effective_build_queue_id(&actual);
    let effective_pos = resolve_effective_build_position(&actual, build_q_id);

    let (initial_decision, cached_build) = {
        let guard = state_ref.lock().await;
        let decision = evaluate_reconciliation_decision(&guard, &actual, prefs, build_q_id);
        (decision, guard.last_build.clone())
    };

    let (initial_diverged, clear_previous_selections, initial_need_build_fetch, initial_skip_runes) =
        match initial_decision {
            ReconciliationDecision::AlreadyReconciled => {
                return Ok(FinalReconcileOutcome::AlreadyReconciled);
            }
            ReconciliationDecision::Diverged {
                clear_previous_selections, need_build_fetch, skip_runes,
            } => (true, clear_previous_selections, need_build_fetch, skip_runes),
            ReconciliationDecision::SafetyReinject { need_build_fetch, skip_runes } => {
                (false, false, need_build_fetch, skip_runes)
            }
        };

    if clear_previous_selections {
        gateway.clear_selections();
    }
    if initial_diverged || initial_need_build_fetch {
        gateway.cancel_pending_tasks().await;
    }

    let (fetched_build, prefetched_summoner_id) = if !initial_need_build_fetch
        && let Some(existing) = cached_build
        && build_matches_payload(&existing, &actual, build_q_id)
    {
        let should_fetch = needs_lcu_injection(prefs, &existing, initial_skip_runes);
        let summoner = prefetch_summoner_id(gateway, should_fetch).await;
        (existing, summoner)
    } else {
        let should_fetch = (!initial_skip_runes && prefs.auto_inject_runes)
            || prefs.auto_inject_spells
            || prefs.auto_inject_items;
        let (build_res, summoner) = tokio::join!(
            gateway.fetch_build(actual.champion_id, build_q_id, effective_pos.as_deref()),
            prefetch_summoner_id(gateway, should_fetch),
        );
        (build_res?, summoner)
    };

    let inject_guard = gateway.lock_injection().await;

    let (champion_diverged, need_build_emit, skip_runes, latest_cached_build) = {
        let mut guard = state_ref.lock().await;
        if !initial_diverged
            && guard.last_payload.as_ref().is_none_or(|p| {
                selection_scope_changed_for_queue(p, &actual, build_q_id)
            })
        {
            return Ok(if guard.last_payload.is_none() {
                FinalReconcileOutcome::SessionEnded
            } else {
                FinalReconcileOutcome::SkippedNoLockedChampion
            });
        }
        let (diverged, need_emit, skip_runes) =
            match evaluate_reconciliation_decision(&guard, &actual, prefs, build_q_id) {
                ReconciliationDecision::AlreadyReconciled => {
                    guard.reconciled_champion_id = Some(actual.champion_id);
                    return Ok(FinalReconcileOutcome::AlreadyReconciled);
                }
                ReconciliationDecision::Diverged { need_build_fetch, skip_runes, .. } => {
                    (true, need_build_fetch, skip_runes)
                }
                ReconciliationDecision::SafetyReinject { need_build_fetch, skip_runes } => {
                    (false, need_build_fetch, skip_runes)
                }
            };
        let matching_build = guard
            .last_build
            .as_ref()
            .filter(|b| build_matches_payload(b, &actual, build_q_id))
            .cloned();
        (diverged, need_emit, skip_runes, matching_build)
    };

    let build = latest_cached_build.unwrap_or(fetched_build);

    let (report_opt, applied_opt) = if needs_lcu_injection(prefs, &build, skip_runes) {
        let summoner_id = match prefetched_summoner_id {
            Some(res) => res?,
            None => gateway.get_summoner_id().await?,
        };
        let (report, applied) = gateway
            .safety_reinject(summoner_id, build_q_id, &build, skip_runes)
            .await;
        (Some(report), Some(applied))
    } else {
        (None, None)
    };

    let should_notify_lock = {
        let mut guard = state_ref.lock().await;
        let notify = should_request_lock_in_attention(guard.last_payload.as_ref(), &actual);
        guard.last_payload = Some(actual.clone());
        guard.last_build = Some(build.clone());
        if let Some(applied) = applied_opt {
            guard.last_applied = Some(applied);
        }
        guard.reconciled_champion_id = Some(actual.champion_id);
        notify
    };
    drop(inject_guard);

    if champion_diverged {
        emitter.emit_champ_selected(actual.clone());
        emitter.emit_recommended_build(build.clone());
    } else if need_build_emit {
        emitter.emit_recommended_build(build.clone());
    }
    if should_notify_lock {
        emitter.request_lock_in_attention();
    }
    emitter.emit_champ_select_reconciled(ChampSelectReconciledPayload {
        champ_selected: actual.clone(),
        build: Some(build),
        champion_diverged,
    });
    if let Some(report) = report_opt {
        emitter.emit_build_injected(report);
    }

    Ok(FinalReconcileOutcome::Reconciled {
        champion_id: actual.champion_id,
        champion_diverged,
        cleared_selections: clear_previous_selections,
    })
}

#[cfg(test)]
#[path = "reconcile_tests.rs"]
mod tests;

#[cfg(test)]
#[path = "reconcile_rune_skip_tests.rs"]
mod rune_skip_tests;

#[cfg(test)]
#[path = "reconcile_scope_tests.rs"]
mod scope_tests;
