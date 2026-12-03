use super::*;
use crate::models::{QUEUE_ARAM, QUEUE_SOLO_DUO, QueueMode};
use std::sync::atomic::AtomicUsize;

struct SpyGateway {
    session: serde_json::Value,
    queue_id: i32,
    build: ChampionBuild,
    reinject_calls: tokio::sync::Mutex<Vec<(i32, bool)>>,
    summoner_calls: AtomicUsize,
}

impl FinalReconcileGateway for SpyGateway {
    async fn get_champ_select_session(&self) -> Result<Option<serde_json::Value>, String> {
        Ok(Some(self.session.clone()))
    }
    async fn get_current_queue_id(&self) -> Result<i32, String> {
        Ok(self.queue_id)
    }
    async fn get_summoner_id(&self) -> Result<u64, String> {
        self.summoner_calls.fetch_add(1, Ordering::SeqCst);
        Ok(42)
    }
    async fn fetch_build(&self, _: i32, _: i32, _: Option<&str>) -> Result<ChampionBuild, String> {
        Ok(self.build.clone())
    }
    async fn safety_reinject(
        &self,
        _: u64,
        queue_id: i32,
        build: &ChampionBuild,
        skip_runes: bool,
    ) -> (InjectionReport, AppliedInjectionState) {
        self.reinject_calls
            .lock()
            .await
            .push((build.champion_id, skip_runes));
        let report = InjectionReport {
            champion_name: build.champion_name.clone(),
            runes_injected: !skip_runes && build.supports_runes,
            spells_injected: build.supports_spells,
            items_injected: true,
            message: "OK".to_string(),
        };
        let mut applied = AppliedInjectionState::from_report(queue_id, build, &report);
        if skip_runes && build.supports_runes {
            applied.runes_injected = true;
        }
        (report, applied)
    }
    fn clear_selections(&self) {}
    async fn cancel_pending_tasks(&self) {}
}

#[derive(Default)]
struct NoopEmitter {
    injected_count: AtomicUsize,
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

#[tokio::test]
async fn test_reconcile_skips_rune_reapplication_when_already_injected() {
    let session = serde_json::json!({
        "localPlayerCellId": 0,
        "actions": [[{ "actorCellId": 0, "type": "pick", "championId": 157, "completed": true }]],
        "myTeam": [{ "cellId": 0, "championId": 157, "assignedPosition": "middle" }],
        "timer": {
            "phase": "FINALIZATION",
            "adjustedTimeLeftInPhase": 2500,
            "isInfinite": false
        }
    });
    let yasuo_build = ChampionBuild {
        champion_id: 157,
        champion_name: "Yasuo".to_string(),
        supports_runes: true,
        supports_spells: true,
        ..Default::default()
    };
    let gw = SpyGateway {
        session,
        queue_id: QUEUE_SOLO_DUO,
        build: yasuo_build.clone(),
        reinject_calls: tokio::sync::Mutex::new(Vec::new()),
        summoner_calls: AtomicUsize::new(0),
    };
    let emitter = NoopEmitter::default();
    let state = Arc::new(tokio::sync::Mutex::new(ChampSelectSessionState {
        last_payload: Some(ChampSelectedPayload {
            champion_id: 157,
            queue_id: QUEUE_SOLO_DUO,
            queue_mode: QueueMode::SummonersRift,
            locked_in: true,
            assigned_position: Some("mid".to_string()),
            ..Default::default()
        }),
        last_build: Some(yasuo_build),
        last_applied: Some(AppliedInjectionState {
            champion_id: 157,
            queue_id: QUEUE_SOLO_DUO,
            supports_runes: true,
            supports_spells: true,
            runes_injected: true,
            spells_injected: true,
            items_injected: true,
        }),
        ui_displayed_champion_id: Some(157),
        reconciled_champion_id: None,
        ..Default::default()
    }));
    let lock = Arc::new(tokio::sync::Mutex::new(()));
    let q_ref = Arc::new(AtomicI32::new(QUEUE_SOLO_DUO));

    // When all categories are enabled, finalization passes skip_runes = true
    let outcome = reconcile_final_session(
        &gw,
        &emitter,
        &state,
        &lock,
        &q_ref,
        &UserPreferences::default(),
    )
    .await
    .unwrap();
    assert_eq!(
        outcome,
        FinalReconcileOutcome::Reconciled {
            champion_id: 157,
            champion_diverged: false,
            cleared_selections: false,
        }
    );
    assert_eq!(gw.reinject_calls.lock().await.as_slice(), &[(157, true)]);

    // When only runes are enabled and already applied, finalization is AlreadyReconciled (zero LCU calls)
    state.lock().await.reconciled_champion_id = None;
    let runes_only_prefs = UserPreferences {
        auto_inject_runes: true,
        auto_inject_spells: false,
        auto_inject_items: false,
        ..Default::default()
    };
    let noop_outcome =
        reconcile_final_session(&gw, &emitter, &state, &lock, &q_ref, &runes_only_prefs)
            .await
            .unwrap();
    assert_eq!(noop_outcome, FinalReconcileOutcome::AlreadyReconciled);
    assert_eq!(gw.reinject_calls.lock().await.len(), 1);
}

#[tokio::test]
async fn test_reconcile_still_applies_runes_on_late_startup_or_champion_swap() {
    let session = serde_json::json!({
        "localPlayerCellId": 0,
        "actions": [],
        "myTeam": [{ "cellId": 0, "championId": 222 }],
        "timer": {
            "phase": "FINALIZATION",
            "adjustedTimeLeftInPhase": 2000,
            "isInfinite": false
        }
    });
    let jinx_build = ChampionBuild {
        champion_id: 222,
        champion_name: "Jinx".to_string(),
        supports_runes: true,
        supports_spells: true,
        ..Default::default()
    };
    let gw = SpyGateway {
        session,
        queue_id: QUEUE_ARAM,
        build: jinx_build,
        reinject_calls: tokio::sync::Mutex::new(Vec::new()),
        summoner_calls: AtomicUsize::new(0),
    };
    let emitter = NoopEmitter::default();
    let state = Arc::new(tokio::sync::Mutex::new(ChampSelectSessionState::default()));
    let lock = Arc::new(tokio::sync::Mutex::new(()));
    let q_ref = Arc::new(AtomicI32::new(QUEUE_ARAM));

    let outcome = reconcile_final_session(
        &gw,
        &emitter,
        &state,
        &lock,
        &q_ref,
        &UserPreferences::default(),
    )
    .await
    .unwrap();
    assert_eq!(
        outcome,
        FinalReconcileOutcome::Reconciled {
            champion_id: 222,
            champion_diverged: true,
            cleared_selections: false,
        }
    );
    assert_eq!(gw.reinject_calls.lock().await.as_slice(), &[(222, false)]);
    assert_eq!(emitter.injected_count.load(Ordering::SeqCst), 1);
}
