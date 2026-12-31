use super::*;
use std::sync::atomic::AtomicUsize;

pub(super) struct SpyGateway {
    pub(super) session: serde_json::Value,
    pub(super) queue_id: i32,
    pub(super) build: ChampionBuild,
    pub(super) reinject_calls: tokio::sync::Mutex<Vec<(i32, bool, bool)>>,
    pub(super) cached_summoner_id: Option<u64>,
    pub(super) summoner_calls: AtomicUsize,
    pub(super) coordinator: Option<ChampSelectCoordinator>,
    pub(super) lock_wait_entered: Option<Arc<tokio::sync::Notify>>,
}

impl FinalReconcileGateway for SpyGateway {
    async fn get_champ_select_session(&self) -> Result<Option<serde_json::Value>, String> {
        Ok(Some(self.session.clone()))
    }
    async fn get_current_queue_id(&self) -> Result<i32, String> {
        Ok(self.queue_id)
    }
    fn cached_summoner_id(&self) -> Option<u64> {
        self.cached_summoner_id
    }
    async fn get_summoner_id(&self) -> Result<u64, String> {
        self.summoner_calls.fetch_add(1, Ordering::SeqCst);
        Ok(42)
    }
    async fn fetch_build(&self, _: i32, _: i32, _: Option<&str>) -> Result<ChampionBuild, String> {
        Ok(self.build.clone())
    }
    async fn lock_injection(&self) -> Option<tokio::sync::OwnedMutexGuard<()>> {
        if let Some(notify) = &self.lock_wait_entered {
            notify.notify_one();
        }
        match &self.coordinator {
            Some(coord) => Some(coord.lock_injection_owned().await),
            None => None,
        }
    }
    async fn safety_reinject(
        &self,
        _: u64,
        queue_id: i32,
        build: &ChampionBuild,
        skip_runes: bool,
        skip_spells: bool,
    ) -> (InjectionReport, AppliedInjectionState) {
        self.reinject_calls
            .lock()
            .await
            .push((build.champion_id, skip_runes, skip_spells));
        let report = InjectionReport {
            champion_name: build.champion_name.clone(),
            runes_injected: !skip_runes && build.supports_runes,
            spells_injected: !skip_spells && build.supports_spells,
            items_injected: true,
            message: "OK".to_string(),
        };
        let mut applied = AppliedInjectionState::from_report(queue_id, build, &report);
        if skip_runes && build.supports_runes {
            applied.runes_injected = true;
        }
        if skip_spells && build.supports_spells {
            applied.spells_injected = true;
        }
        (report, applied)
    }
    fn clear_selections(&self) {}
    async fn cancel_pending_tasks(&self) {}
}

#[derive(Default)]
pub(super) struct NoopEmitter {
    pub(super) injected_count: AtomicUsize,
}

impl ReconcileEventEmitter for NoopEmitter {
    fn emit_champ_selected(&self, _: ChampSelectedPayload) {}
    fn emit_recommended_build(&self, _: ChampionBuild) {}
    fn emit_champ_select_reconciled(&self, _: ChampSelectReconciledPayload) {}
    fn emit_build_injected(&self, _: InjectionReport) {
        self.injected_count.fetch_add(1, Ordering::SeqCst);
    }
    fn emit_champ_select_ended(&self) {}
    fn request_lock_in_attention(&self) {}
}
