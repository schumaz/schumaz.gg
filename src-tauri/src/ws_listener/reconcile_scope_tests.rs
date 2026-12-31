use super::*;
use crate::models::{QUEUE_PRACTICE_TOOL, QUEUE_SOLO_DUO, QueueMode};
use std::sync::atomic::AtomicUsize;

struct ScopeSpyGateway {
    session: serde_json::Value,
    queue_id: i32,
    build: ChampionBuild,
    cached_summoner_id: Option<u64>,
    queue_calls: AtomicUsize,
    summoner_calls: AtomicUsize,
    reinject_calls: AtomicUsize,
    injected_summoner_ids: tokio::sync::Mutex<Vec<u64>>,
    coordinator: Option<ChampSelectCoordinator>,
    summoner_fetched: Option<Arc<tokio::sync::Notify>>,
    lock_wait_entered: Option<Arc<tokio::sync::Notify>>,
}

impl FinalReconcileGateway for ScopeSpyGateway {
    async fn get_champ_select_session(&self) -> Result<Option<serde_json::Value>, String> {
        Ok(Some(self.session.clone()))
    }
    async fn get_current_queue_id(&self) -> Result<i32, String> {
        self.queue_calls.fetch_add(1, Ordering::SeqCst);
        Ok(self.queue_id)
    }
    fn cached_summoner_id(&self) -> Option<u64> {
        self.cached_summoner_id
    }
    async fn get_summoner_id(&self) -> Result<u64, String> {
        self.summoner_calls.fetch_add(1, Ordering::SeqCst);
        if let Some(notify) = &self.summoner_fetched {
            notify.notify_one();
        }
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
        summoner_id: u64,
        queue_id: i32,
        build: &ChampionBuild,
        _: bool,
        _: bool,
    ) -> (InjectionReport, AppliedInjectionState) {
        self.reinject_calls.fetch_add(1, Ordering::SeqCst);
        self.injected_summoner_ids.lock().await.push(summoner_id);
        let report = InjectionReport {
            champion_name: build.champion_name.clone(),
            runes_injected: build.supports_runes,
            spells_injected: build.supports_spells,
            items_injected: true,
            message: "OK".to_string(),
        };
        let applied = AppliedInjectionState::from_report(queue_id, build, &report);
        (report, applied)
    }
    fn clear_selections(&self) {}
    async fn cancel_pending_tasks(&self) {}
}

struct NoopScopeEmitter;

impl ReconcileEventEmitter for NoopScopeEmitter {
    fn emit_champ_selected(&self, _: ChampSelectedPayload) {}
    fn emit_recommended_build(&self, _: ChampionBuild) {}
    fn emit_champ_select_reconciled(&self, _: ChampSelectReconciledPayload) {}
    fn emit_build_injected(&self, _: InjectionReport) {}
    fn emit_champ_select_ended(&self) {}
    fn request_lock_in_attention(&self) {}
}

#[tokio::test]
async fn test_reconcile_skips_queue_fetch_when_practice_tool_queue_is_cached() {
    let session = serde_json::json!({
        "localPlayerCellId": 0,
        "actions": [[{ "actorCellId": 0, "type": "pick", "championId": 157, "completed": true }]],
        "myTeam": [{ "cellId": 0, "championId": 157 }],
        "timer": { "phase": "FINALIZATION", "adjustedTimeLeftInPhase": 2000, "isInfinite": false }
    });
    let build = ChampionBuild {
        champion_id: 157,
        champion_name: "Yasuo".to_string(),
        supports_runes: true,
        supports_spells: true,
        ..Default::default()
    };
    let gw = ScopeSpyGateway {
        session,
        queue_id: QUEUE_PRACTICE_TOOL,
        build: build.clone(),
        cached_summoner_id: Some(42),
        queue_calls: AtomicUsize::new(0),
        summoner_calls: AtomicUsize::new(0),
        reinject_calls: AtomicUsize::new(0),
        injected_summoner_ids: tokio::sync::Mutex::new(Vec::new()),
        coordinator: None,
        summoner_fetched: None,
        lock_wait_entered: None,
    };
    let state = Arc::new(tokio::sync::Mutex::new(ChampSelectSessionState {
        last_payload: Some(ChampSelectedPayload {
            champion_id: 157,
            queue_id: QUEUE_PRACTICE_TOOL,
            queue_mode: QueueMode::PracticeTool,
            locked_in: true,
            ..Default::default()
        }),
        last_build: Some(build),
        ui_displayed_champion_id: Some(157),
        ..Default::default()
    }));
    let lock = Arc::new(tokio::sync::Mutex::new(()));
    let q_ref = Arc::new(AtomicI32::new(QUEUE_PRACTICE_TOOL));

    let outcome = reconcile_final_session(
        &gw,
        &NoopScopeEmitter,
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
    assert_eq!(gw.queue_calls.load(Ordering::SeqCst), 0);
    assert_eq!(gw.reinject_calls.load(Ordering::SeqCst), 1);
}

#[tokio::test]
async fn test_reconcile_aborts_when_lane_swaps_while_waiting_for_inject_lock() {
    let session = serde_json::json!({
        "localPlayerCellId": 0,
        "actions": [[{ "actorCellId": 0, "type": "pick", "championId": 157, "completed": true }]],
        "myTeam": [{ "cellId": 0, "championId": 157, "assignedPosition": "middle" }],
        "timer": { "phase": "FINALIZATION", "adjustedTimeLeftInPhase": 2400, "isInfinite": false }
    });
    let build = ChampionBuild {
        champion_id: 157,
        champion_name: "Yasuo".to_string(),
        supports_runes: true,
        supports_spells: true,
        ..Default::default()
    };
    let coordinator = ChampSelectCoordinator::default();
    let lock_wait_entered = Arc::new(tokio::sync::Notify::new());
    let gw = Arc::new(ScopeSpyGateway {
        session,
        queue_id: QUEUE_SOLO_DUO,
        build: build.clone(),
        cached_summoner_id: Some(42),
        queue_calls: AtomicUsize::new(0),
        summoner_calls: AtomicUsize::new(0),
        reinject_calls: AtomicUsize::new(0),
        injected_summoner_ids: tokio::sync::Mutex::new(Vec::new()),
        coordinator: Some(coordinator.clone()),
        summoner_fetched: None,
        lock_wait_entered: Some(Arc::clone(&lock_wait_entered)),
    });
    let initial_payload = ChampSelectedPayload {
        champion_id: 157,
        queue_id: QUEUE_SOLO_DUO,
        queue_mode: QueueMode::SummonersRift,
        locked_in: true,
        assigned_position: Some("mid".to_string()),
        ..Default::default()
    };
    let state = Arc::new(tokio::sync::Mutex::new(ChampSelectSessionState {
        last_payload: Some(initial_payload.clone()),
        last_build: Some(build),
        ui_displayed_champion_id: Some(157),
        ..Default::default()
    }));
    let lock = Arc::new(tokio::sync::Mutex::new(()));
    let q_ref = Arc::new(AtomicI32::new(QUEUE_SOLO_DUO));

    let guard = coordinator.lock_injection_owned().await;
    let task = {
        let (gw, state, q_ref) = (Arc::clone(&gw), Arc::clone(&state), Arc::clone(&q_ref));
        tokio::spawn(async move {
            reconcile_final_session(
                &*gw,
                &NoopScopeEmitter,
                &state,
                &lock,
                &q_ref,
                &UserPreferences::default(),
            )
            .await
        })
    };

    lock_wait_entered.notified().await;
    let mut top_payload = initial_payload;
    top_payload.assigned_position = Some("top".to_string());
    state.lock().await.record_processed(top_payload);
    drop(guard);

    assert_eq!(
        task.await.unwrap().unwrap(),
        FinalReconcileOutcome::SkippedNoLockedChampion
    );
    assert_eq!(gw.reinject_calls.load(Ordering::SeqCst), 0);
}

#[tokio::test]
async fn test_reconcile_prioritizes_cached_summoner_id_and_fetches_outside_inject_lock() {
    let session = serde_json::json!({
        "localPlayerCellId": 0,
        "actions": [[{ "actorCellId": 0, "type": "pick", "championId": 157, "completed": true }]],
        "myTeam": [{ "cellId": 0, "championId": 157, "assignedPosition": "middle" }],
        "timer": { "phase": "FINALIZATION", "adjustedTimeLeftInPhase": 2400, "isInfinite": false }
    });
    let build = ChampionBuild {
        champion_id: 157,
        champion_name: "Yasuo".to_string(),
        supports_runes: true,
        supports_spells: true,
        ..Default::default()
    };
    let make_state = || {
        Arc::new(tokio::sync::Mutex::new(ChampSelectSessionState {
            last_payload: Some(ChampSelectedPayload {
                champion_id: 157,
                queue_id: QUEUE_SOLO_DUO,
                queue_mode: QueueMode::SummonersRift,
                locked_in: true,
                assigned_position: Some("mid".to_string()),
                ..Default::default()
            }),
            last_build: Some(build.clone()),
            ui_displayed_champion_id: Some(157),
            ..Default::default()
        }))
    };

    // 1. Cached summoner_id hit: skips LCU get_summoner_id() completely.
    let cached_gw = ScopeSpyGateway {
        session: session.clone(),
        queue_id: QUEUE_SOLO_DUO,
        build: build.clone(),
        cached_summoner_id: Some(888),
        queue_calls: AtomicUsize::new(0),
        summoner_calls: AtomicUsize::new(0),
        reinject_calls: AtomicUsize::new(0),
        injected_summoner_ids: tokio::sync::Mutex::new(Vec::new()),
        coordinator: None,
        summoner_fetched: None,
        lock_wait_entered: None,
    };
    let lock = Arc::new(tokio::sync::Mutex::new(()));
    let q_ref = Arc::new(AtomicI32::new(QUEUE_SOLO_DUO));
    reconcile_final_session(
        &cached_gw, &NoopScopeEmitter, &make_state(), &lock, &q_ref, &UserPreferences::default(),
    )
    .await
    .unwrap();
    assert_eq!(cached_gw.summoner_calls.load(Ordering::SeqCst), 0);
    assert_eq!(cached_gw.injected_summoner_ids.lock().await.as_slice(), &[888]);

    // 2. Cache miss: fallback get_summoner_id() completes strictly BEFORE lock_injection().
    let coordinator = ChampSelectCoordinator::default();
    let summoner_fetched = Arc::new(tokio::sync::Notify::new());
    let miss_gw = Arc::new(ScopeSpyGateway {
        session,
        queue_id: QUEUE_SOLO_DUO,
        build: build.clone(),
        cached_summoner_id: None,
        queue_calls: AtomicUsize::new(0),
        summoner_calls: AtomicUsize::new(0),
        reinject_calls: AtomicUsize::new(0),
        injected_summoner_ids: tokio::sync::Mutex::new(Vec::new()),
        coordinator: Some(coordinator.clone()),
        summoner_fetched: Some(Arc::clone(&summoner_fetched)),
        lock_wait_entered: None,
    });
    let state = make_state();
    let guard = coordinator.lock_injection_owned().await;
    let task = {
        let (gw, state, lock, q_ref) = (Arc::clone(&miss_gw), Arc::clone(&state), Arc::clone(&lock), Arc::clone(&q_ref));
        tokio::spawn(async move {
            reconcile_final_session(&*gw, &NoopScopeEmitter, &state, &lock, &q_ref, &UserPreferences::default()).await
        })
    };

    summoner_fetched.notified().await;
    assert_eq!(miss_gw.reinject_calls.load(Ordering::SeqCst), 0);
    drop(guard);

    task.await.unwrap().unwrap();
    assert_eq!(miss_gw.summoner_calls.load(Ordering::SeqCst), 1);
    assert_eq!(miss_gw.reinject_calls.load(Ordering::SeqCst), 1);
    assert_eq!(miss_gw.injected_summoner_ids.lock().await.as_slice(), &[42]);
}
