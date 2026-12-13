use std::future::Future;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use tauri_specta::Event as SpectaEvent;
use tokio::sync::Mutex;

use super::target::is_standard_target_still_active;
use crate::build_provider::ChampionBuild;
use crate::lcu_injector::{AppliedInjectionState, InjectionReport};
use crate::models;
use crate::ws_listener::coordinator::ChampSelectCoordinator;
use crate::ws_listener::extract::{QUEUE_PRACTICE_TOOL, QUEUE_SOLO_DUO};
use crate::ws_listener::lobby_actions::reinject_active_lobby_filter_update;
use crate::ws_listener::reconcile_state::{ChampSelectSessionState, record_filter_updated_build};

pub(crate) trait FilterReinjectGateway: Send + Sync {
    fn fetch_build(
        &self,
        champion_id: i32,
        queue_id: i32,
        effective_position: Option<&str>,
        tier: Option<&str>,
        region: Option<&str>,
        patch: Option<&str>,
    ) -> impl Future<Output = Result<ChampionBuild, String>> + Send;
    fn clear_champion_selection(&self, champion_id: i32);
    fn emit_recommended_build(&self, build: ChampionBuild);
    fn resolve_summoner_id(&self) -> impl Future<Output = Option<u64>> + Send {
        async { None }
    }
    fn reinject_lobby_filter_update(
        &self,
        champion_id: i32,
        build: &ChampionBuild,
        summoner_id: Option<u64>,
    ) -> impl Future<Output = bool> + Send;
    fn inject_standard_build(
        &self,
        queue_id: i32,
        build: &ChampionBuild,
        summoner_id: Option<u64>,
    ) -> impl Future<Output = Option<(InjectionReport, AppliedInjectionState)>> + Send;
    fn emit_build_injected(&self, report: InjectionReport);
    fn set_claimed_seq(&self, _seq: Option<u64>) {}
}

pub(super) struct LiveFilterReinjectGateway<'a> {
    pub(super) app_handle: &'a tauri::AppHandle,
    pub(super) coordinator: &'a ChampSelectCoordinator,
    pub(super) claimed_seq: AtomicU64,
    pub(super) state_ref: &'a Arc<Mutex<ChampSelectSessionState>>,
    pub(super) phase_ref: &'a Arc<Mutex<String>>,
}

impl FilterReinjectGateway for LiveFilterReinjectGateway<'_> {
    fn set_claimed_seq(&self, seq: Option<u64>) {
        self.claimed_seq.store(seq.unwrap_or(0), Ordering::SeqCst);
    }

    async fn fetch_build(
        &self,
        champion_id: i32,
        queue_id: i32,
        effective_position: Option<&str>,
        tier: Option<&str>,
        region: Option<&str>,
        patch: Option<&str>,
    ) -> Result<ChampionBuild, String> {
        let http_client = crate::build_provider::shared_http_client();
        crate::build_provider::get_recommended_build_with_filters(
            http_client, champion_id, queue_id, effective_position, tier, region, patch,
        )
        .await
    }

    fn clear_champion_selection(&self, champion_id: i32) {
        crate::lcu_injector::clear_champion_selection_for_champion(champion_id);
    }

    fn emit_recommended_build(&self, build: ChampionBuild) {
        let _ = models::RecommendedBuild(build).emit(self.app_handle);
    }

    async fn resolve_summoner_id(&self) -> Option<u64> {
        if let Some(id) = crate::lcu_connector::current_connected_summoner_id() {
            return Some(id);
        }
        let conn = crate::lcu_connector::LcuConnection::connect_async().await.ok()?;
        conn.get_current_summoner_id().await.ok()
    }

    async fn reinject_lobby_filter_update(
        &self,
        champion_id: i32,
        build: &ChampionBuild,
        summoner_id: Option<u64>,
    ) -> bool {
        reinject_active_lobby_filter_update(champion_id, build, summoner_id, self.app_handle).await
    }

    async fn inject_standard_build(
        &self,
        queue_id: i32,
        build: &ChampionBuild,
        summoner_id: Option<u64>,
    ) -> Option<(InjectionReport, AppliedInjectionState)> {
        let summoner_id = summoner_id?;
        let conn = crate::lcu_connector::LcuConnection::connect_async().await.ok()?;
        let seq = self.claimed_seq.load(Ordering::SeqCst);
        if seq != 0 && !self.coordinator.is_current(seq) {
            return None;
        }
        if !is_standard_target_still_active(self.state_ref, self.phase_ref, build.champion_id)
            .await
        {
            return None;
        }
        let effective_q = if queue_id == 0 || queue_id == QUEUE_PRACTICE_TOOL {
            QUEUE_SOLO_DUO
        } else {
            queue_id
        };
        let report = crate::lcu_injector::inject_champion_build_with_options_for_queue(
            &conn, summoner_id, Some(effective_q), build, false,
        )
        .await;
        let applied = AppliedInjectionState::from_report(effective_q, build, &report);
        record_filter_updated_build(build.clone(), applied.clone()).await;
        Some((report, applied))
    }

    fn emit_build_injected(&self, report: InjectionReport) {
        let _ = models::BuildInjected(report).emit(self.app_handle);
    }
}
