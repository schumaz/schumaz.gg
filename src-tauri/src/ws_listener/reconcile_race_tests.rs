use super::*;
use crate::models::{QUEUE_ARAM, QUEUE_SOLO_DUO};
use std::sync::atomic::AtomicUsize;

struct RaceGateway {
    session: Option<serde_json::Value>,
    queue_id: i32,
    build: ChampionBuild,
    fetch_entered: Option<Arc<tokio::sync::Notify>>,
    fetch_proceed: Option<Arc<tokio::sync::Notify>>,
    reinject_calls: AtomicUsize,
    event_log: Arc<tokio::sync::Mutex<Vec<String>>>,
}

impl FinalReconcileGateway for RaceGateway {
    async fn get_champ_select_session(&self) -> Result<Option<serde_json::Value>, String> {
        Ok(self.session.clone())
    }
    async fn get_current_queue_id(&self) -> Result<i32, String> {
        Ok(self.queue_id)
    }
    fn cached_summoner_id(&self) -> Option<u64> {
        Some(42)
    }
    async fn get_summoner_id(&self) -> Result<u64, String> {
        Ok(42)
    }
    async fn fetch_build(&self, _: i32, _: i32, _: Option<&str>) -> Result<ChampionBuild, String> {
        if let Some(entered) = &self.fetch_entered {
            entered.notify_one();
        }
        if let Some(proceed) = &self.fetch_proceed {
            proceed.notified().await;
        }
        Ok(self.build.clone())
    }
    async fn safety_reinject(
        &self,
        _summoner_id: u64,
        queue_id: i32,
        build: &ChampionBuild,
        _skip_runes: bool,
        _skip_spells: bool,
    ) -> (InjectionReport, AppliedInjectionState) {
        self.reinject_calls.fetch_add(1, Ordering::SeqCst);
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
    async fn sync_phase_before_end(&self) {
        self.event_log.lock().await.push("sync-phase".to_string());
    }
}

struct RecordingEmitter {
    event_log: Arc<tokio::sync::Mutex<Vec<String>>>,
}

impl ReconcileEventEmitter for RecordingEmitter {
    fn emit_champ_selected(&self, p: ChampSelectedPayload) {
        if let Ok(mut log) = self.event_log.try_lock() {
            log.push(format!("champ-selected:{}", p.champion_id));
        }
    }
    fn emit_recommended_build(&self, b: ChampionBuild) {
        if let Ok(mut log) = self.event_log.try_lock() {
            log.push(format!("recommended-build:{}", b.champion_id));
        }
    }
    fn emit_champ_select_reconciled(&self, p: ChampSelectReconciledPayload) {
        if let Ok(mut log) = self.event_log.try_lock() {
            log.push(format!("champ-select-reconciled:{}", p.champ_selected.champion_id));
        }
    }
    fn emit_build_injected(&self, r: InjectionReport) {
        if let Ok(mut log) = self.event_log.try_lock() {
            log.push(format!("build-injected:{}", r.champion_name));
        }
    }
    fn emit_champ_select_ended(&self) {
        if let Ok(mut log) = self.event_log.try_lock() {
            log.push("champ-select-ended".to_string());
        }
    }
    fn request_lock_in_attention(&self) {}
}

fn aram_finalization_session(champion_id: i32) -> serde_json::Value {
    serde_json::json!({
        "localPlayerCellId": 0,
        "actions": [],
        "myTeam": [{ "cellId": 0, "championId": champion_id }],
        "timer": {
            "phase": "FINALIZATION",
            "adjustedTimeLeftInPhase": 2200,
            "isInfinite": false
        }
    })
}

fn aram_payload(champion_id: i32) -> ChampSelectedPayload {
    ChampSelectedPayload {
        champion_id,
        queue_id: QUEUE_ARAM,
        queue_mode: QueueMode::Aram,
        locked_in: true,
        assigned_position: None,
        ..Default::default()
    }
}

#[tokio::test]
async fn test_reconcile_aborts_on_dodge_during_initial_diverged_fetch() {
    let fetch_entered = Arc::new(tokio::sync::Notify::new());
    let fetch_proceed = Arc::new(tokio::sync::Notify::new());
    let event_log = Arc::new(tokio::sync::Mutex::new(Vec::new()));
    let gw = Arc::new(RaceGateway {
        session: Some(aram_finalization_session(222)),
        queue_id: QUEUE_ARAM,
        build: ChampionBuild {
            champion_id: 222,
            champion_name: "Jinx".to_string(),
            supports_runes: true,
            ..Default::default()
        },
        fetch_entered: Some(Arc::clone(&fetch_entered)),
        fetch_proceed: Some(Arc::clone(&fetch_proceed)),
        reinject_calls: AtomicUsize::new(0),
        event_log: Arc::clone(&event_log),
    });
    let emitter = Arc::new(RecordingEmitter { event_log: Arc::clone(&event_log) });
    // Backend stuck on Tristana (18) while LCU moved to Jinx (222) -> initial_diverged = true
    let state = Arc::new(tokio::sync::Mutex::new(ChampSelectSessionState {
        last_payload: Some(aram_payload(18)),
        ui_displayed_champion_id: Some(18),
        ..Default::default()
    }));
    let lock = Arc::new(tokio::sync::Mutex::new(()));
    let q_ref = Arc::new(AtomicI32::new(QUEUE_ARAM));

    let task = {
        let (gw, emitter, state, lock, q_ref) = (
            Arc::clone(&gw),
            Arc::clone(&emitter),
            Arc::clone(&state),
            Arc::clone(&lock),
            Arc::clone(&q_ref),
        );
        tokio::spawn(async move {
            reconcile_final_session(&*gw, &*emitter, &state, &lock, &q_ref, &UserPreferences::default())
                .await
        })
    };

    fetch_entered.notified().await;
    state.lock().await.reset_session();
    fetch_proceed.notify_one();

    let outcome = task.await.unwrap().unwrap();
    assert_eq!(outcome, FinalReconcileOutcome::SessionEnded);
    assert_eq!(gw.reinject_calls.load(Ordering::SeqCst), 0);
    assert!(event_log.lock().await.is_empty());
    let guard = state.lock().await;
    assert!(guard.last_payload.is_none());
    assert_eq!(guard.session_epoch, 1);
}

#[tokio::test]
async fn test_reconcile_aborts_on_third_champion_swap_during_initial_diverged_fetch() {
    let fetch_entered = Arc::new(tokio::sync::Notify::new());
    let fetch_proceed = Arc::new(tokio::sync::Notify::new());
    let event_log = Arc::new(tokio::sync::Mutex::new(Vec::new()));
    let gw = Arc::new(RaceGateway {
        session: Some(aram_finalization_session(222)),
        queue_id: QUEUE_ARAM,
        build: ChampionBuild {
            champion_id: 222,
            champion_name: "Jinx".to_string(),
            supports_runes: true,
            ..Default::default()
        },
        fetch_entered: Some(Arc::clone(&fetch_entered)),
        fetch_proceed: Some(Arc::clone(&fetch_proceed)),
        reinject_calls: AtomicUsize::new(0),
        event_log: Arc::clone(&event_log),
    });
    let emitter = Arc::new(RecordingEmitter { event_log: Arc::clone(&event_log) });
    // Started on Tristana (18), reconcile fetched Jinx (222), then WS moves to 3rd champ Yasuo (157)
    let state = Arc::new(tokio::sync::Mutex::new(ChampSelectSessionState {
        last_payload: Some(aram_payload(18)),
        ui_displayed_champion_id: Some(18),
        ..Default::default()
    }));
    let lock = Arc::new(tokio::sync::Mutex::new(()));
    let q_ref = Arc::new(AtomicI32::new(QUEUE_ARAM));

    let task = {
        let (gw, emitter, state, lock, q_ref) = (
            Arc::clone(&gw),
            Arc::clone(&emitter),
            Arc::clone(&state),
            Arc::clone(&lock),
            Arc::clone(&q_ref),
        );
        tokio::spawn(async move {
            reconcile_final_session(&*gw, &*emitter, &state, &lock, &q_ref, &UserPreferences::default())
                .await
        })
    };

    fetch_entered.notified().await;
    state.lock().await.record_processed(aram_payload(157));
    fetch_proceed.notify_one();

    let outcome = task.await.unwrap().unwrap();
    assert_eq!(outcome, FinalReconcileOutcome::SkippedNoLockedChampion);
    assert_eq!(gw.reinject_calls.load(Ordering::SeqCst), 0);
    assert!(event_log.lock().await.is_empty());
    assert_eq!(
        state.lock().await.last_payload.as_ref().map(|p| p.champion_id),
        Some(157)
    );
}

#[tokio::test]
async fn test_reconcile_syncs_phase_before_emitting_ended_when_session_is_none() {
    let event_log = Arc::new(tokio::sync::Mutex::new(Vec::new()));
    let gw = RaceGateway {
        session: None,
        queue_id: QUEUE_SOLO_DUO,
        build: ChampionBuild::default(),
        fetch_entered: None,
        fetch_proceed: None,
        reinject_calls: AtomicUsize::new(0),
        event_log: Arc::clone(&event_log),
    };
    let emitter = RecordingEmitter { event_log: Arc::clone(&event_log) };
    let state = Arc::new(tokio::sync::Mutex::new(ChampSelectSessionState {
        last_payload: Some(aram_payload(18)),
        ..Default::default()
    }));
    let lock = Arc::new(tokio::sync::Mutex::new(()));
    let q_ref = Arc::new(AtomicI32::new(QUEUE_SOLO_DUO));
    let prefs = UserPreferences::default();

    let first = reconcile_final_session(&gw, &emitter, &state, &lock, &q_ref, &prefs)
        .await
        .unwrap();
    assert_eq!(first, FinalReconcileOutcome::SessionEnded);
    assert_eq!(q_ref.load(Ordering::Relaxed), 0);
    assert_eq!(
        event_log.lock().await.as_slice(),
        &["sync-phase", "champ-select-ended"]
    );
    assert!(state.lock().await.last_payload.is_none());
    assert_eq!(state.lock().await.session_epoch, 1);

    // Without an active session, neither phase sync nor ChampSelectEnded fires
    event_log.lock().await.clear();
    let second = reconcile_final_session(&gw, &emitter, &state, &lock, &q_ref, &prefs)
        .await
        .unwrap();
    assert_eq!(second, FinalReconcileOutcome::SessionEnded);
    assert!(event_log.lock().await.is_empty());
}
