use std::future::Future;
use std::sync::Arc;
use tauri_specta::Event as SpectaEvent;

use crate::build_provider::ChampionBuild;
use crate::lcu_injector::{AppliedInjectionState, InjectionReport};
use crate::models::{self, ChampSelectReconciledPayload};
use crate::ws_listener::coordinator::ChampSelectCoordinator;
use crate::ws_listener::extract::ChampSelectedPayload;

/// Gateway abstraction for querying LCU and applying safety re-injection (mockable in tests).
pub trait FinalReconcileGateway: Send + Sync {
    fn get_champ_select_session(
        &self,
    ) -> impl Future<Output = Result<Option<serde_json::Value>, String>> + Send;
    fn get_current_queue_id(&self) -> impl Future<Output = Result<i32, String>> + Send;
    fn cached_summoner_id(&self) -> Option<u64> {
        None
    }
    fn get_summoner_id(&self) -> impl Future<Output = Result<u64, String>> + Send;
    fn fetch_build(
        &self,
        champion_id: i32,
        queue_id: i32,
        assigned_position: Option<&str>,
    ) -> impl Future<Output = Result<ChampionBuild, String>> + Send;
    /// Acquires the shared injection lock so post-lock re-evaluation, injection, and commit stay atomic.
    fn lock_injection(
        &self,
    ) -> impl Future<Output = Option<tokio::sync::OwnedMutexGuard<()>>> + Send {
        async { None }
    }
    /// Performs safety re-injection; callers must hold the guard returned by `lock_injection`.
    fn safety_reinject(
        &self,
        summoner_id: u64,
        queue_id: i32,
        build: &ChampionBuild,
        skip_runes: bool,
        skip_spells: bool,
    ) -> impl Future<Output = (InjectionReport, AppliedInjectionState)> + Send;
    fn clear_selections(&self);
    fn cancel_pending_tasks(&self) -> impl Future<Output = ()> + Send;
    /// Synchronizes gameflow phase before emitting `ChampSelectEnded` when a session ends.
    fn sync_phase_before_end(&self) -> impl Future<Output = ()> + Send {
        async {}
    }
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
    fn emit_champ_selected(&self, payload: ChampSelectedPayload) {
        let _ = models::ChampSelected(payload).emit(&self.handle);
    }

    fn emit_recommended_build(&self, build: ChampionBuild) {
        let _ = models::RecommendedBuild(build).emit(&self.handle);
    }

    fn emit_champ_select_reconciled(&self, payload: ChampSelectReconciledPayload) {
        let _ = models::ChampSelectReconciled(payload).emit(&self.handle);
    }

    fn emit_build_injected(&self, report: InjectionReport) {
        let _ = models::BuildInjected(report).emit(&self.handle);
    }

    fn emit_champ_select_ended(&self) {
        let _ = models::ChampSelectEnded.emit(&self.handle);
    }

    fn request_lock_in_attention(&self) {
        crate::request_taskbar_attention(&self.handle);
    }
}

pub struct LiveLcuReconcileGateway {
    pub handle: tauri::AppHandle,
    pub conn: Arc<crate::lcu_connector::LcuConnection>,
    pub coordinator: ChampSelectCoordinator,
}

impl FinalReconcileGateway for LiveLcuReconcileGateway {
    async fn get_champ_select_session(&self) -> Result<Option<serde_json::Value>, String> {
        self.conn.get_champ_select_session().await
    }

    async fn get_current_queue_id(&self) -> Result<i32, String> {
        self.conn.get_current_queue_id().await
    }

    fn cached_summoner_id(&self) -> Option<u64> {
        crate::lcu_connector::current_connected_summoner_id()
    }

    async fn get_summoner_id(&self) -> Result<u64, String> {
        self.conn.resolve_current_summoner_id().await
    }

    async fn fetch_build(
        &self,
        champion_id: i32,
        queue_id: i32,
        assigned_position: Option<&str>,
    ) -> Result<ChampionBuild, String> {
        let http_client = crate::build_provider::shared_http_client();
        crate::build_provider::get_recommended_build_with_filters(
            http_client,
            champion_id,
            queue_id,
            assigned_position,
            None,
            None,
            None,
        )
        .await
    }

    async fn lock_injection(&self) -> Option<tokio::sync::OwnedMutexGuard<()>> {
        Some(self.coordinator.lock_injection_owned().await)
    }

    async fn safety_reinject(
        &self,
        summoner_id: u64,
        queue_id: i32,
        build: &ChampionBuild,
        skip_runes: bool,
        skip_spells: bool,
    ) -> (InjectionReport, AppliedInjectionState) {
        crate::lcu_injector::safety_reinject_build_with_options(
            &self.conn,
            summoner_id,
            queue_id,
            build,
            skip_runes,
            skip_spells,
        )
        .await
    }

    fn clear_selections(&self) {
        crate::lcu_injector::clear_champion_selections();
    }

    async fn cancel_pending_tasks(&self) {
        self.coordinator.cancel_pending().await;
    }

    async fn sync_phase_before_end(&self) {
        let phase_state = crate::ws_listener::reconcile_state::shared_last_gameflow_phase();
        crate::ws_listener::gameflow::sync_gameflow_phase_before_champ_select_end(
            &self.handle,
            &phase_state,
        )
        .await;
    }
}
