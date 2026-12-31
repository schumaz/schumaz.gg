use super::*;
use crate::models::{QUEUE_ARAM, QUEUE_ARAM_MAYHEM, QUEUE_SOLO_DUO, QueueMode};
use std::sync::atomic::AtomicUsize;

#[path = "reconcile_rune_skip_tests/fakes.rs"]
mod fakes;
use fakes::{NoopEmitter, SpyGateway};

#[tokio::test]
async fn test_reconcile_skips_rune_reapplication_when_already_injected() {
    let (session, yasuo_build, mut initial_state) = yasuo_finalization_fixture();
    initial_state.last_applied = Some(AppliedInjectionState {
        champion_id: 157,
        queue_id: QUEUE_SOLO_DUO,
        supports_runes: true,
        supports_spells: true,
        runes_injected: true,
        spells_injected: true,
        items_injected: true,
    });
    let gw = SpyGateway {
        session,
        queue_id: QUEUE_SOLO_DUO,
        build: yasuo_build,
        reinject_calls: tokio::sync::Mutex::new(Vec::new()),
        cached_summoner_id: Some(42),
        summoner_calls: AtomicUsize::new(0),
        coordinator: None,
        lock_wait_entered: None,
    };
    let emitter = NoopEmitter::default();
    let state = Arc::new(tokio::sync::Mutex::new(initial_state));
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
    assert_eq!(
        gw.reinject_calls.lock().await.as_slice(),
        &[(157, true, true)]
    );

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
        cached_summoner_id: None,
        summoner_calls: AtomicUsize::new(0),
        coordinator: None,
        lock_wait_entered: None,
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
    assert_eq!(
        gw.reinject_calls.lock().await.as_slice(),
        &[(222, false, false)]
    );
    assert_eq!(emitter.injected_count.load(Ordering::SeqCst), 1);
}

fn yasuo_finalization_fixture() -> (serde_json::Value, ChampionBuild, ChampSelectSessionState) {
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
    let state = ChampSelectSessionState {
        last_payload: Some(ChampSelectedPayload {
            champion_id: 157,
            queue_id: QUEUE_SOLO_DUO,
            queue_mode: QueueMode::SummonersRift,
            locked_in: true,
            assigned_position: Some("mid".to_string()),
            ..Default::default()
        }),
        last_build: Some(build.clone()),
        last_applied: None,
        ui_displayed_champion_id: Some(157),
        reconciled_champion_id: None,
        ..Default::default()
    };
    (session, build, state)
}

async fn run_locked_reconcile_race(
    prefs: UserPreferences,
    applied: AppliedInjectionState,
) -> (FinalReconcileOutcome, Vec<(i32, bool, bool)>, usize, Option<i32>) {
    let (session, build, initial_state) = yasuo_finalization_fixture();
    let coordinator = ChampSelectCoordinator::default();
    let lock_wait_entered = Arc::new(tokio::sync::Notify::new());
    let gw = Arc::new(SpyGateway {
        session,
        queue_id: QUEUE_SOLO_DUO,
        build: build.clone(),
        reinject_calls: tokio::sync::Mutex::new(Vec::new()),
        cached_summoner_id: Some(42),
        summoner_calls: AtomicUsize::new(0),
        coordinator: Some(coordinator.clone()),
        lock_wait_entered: Some(Arc::clone(&lock_wait_entered)),
    });
    let emitter = Arc::new(NoopEmitter::default());
    let state = Arc::new(tokio::sync::Mutex::new(initial_state));
    let lock = Arc::new(tokio::sync::Mutex::new(()));
    let q_ref = Arc::new(AtomicI32::new(QUEUE_SOLO_DUO));

    let in_flight_guard = coordinator.lock_injection_owned().await;
    let task = {
        let gw = Arc::clone(&gw);
        let emitter = Arc::clone(&emitter);
        let state = Arc::clone(&state);
        tokio::spawn(async move {
            reconcile_final_session(&*gw, &*emitter, &state, &lock, &q_ref, &prefs).await
        })
    };

    lock_wait_entered.notified().await;
    state.lock().await.record_build_and_applied(build, applied);
    drop(in_flight_guard);

    let outcome = task.await.unwrap().unwrap();
    let calls = gw.reinject_calls.lock().await.clone();
    let summoner_calls = gw.summoner_calls.load(Ordering::SeqCst);
    let reconciled_id = state.lock().await.reconciled_champion_id;
    (outcome, calls, summoner_calls, reconciled_id)
}

#[tokio::test]
async fn test_reconcile_reevaluates_last_applied_and_skip_runes_after_acquiring_inject_lock() {
    let (outcome, calls, _, reconciled_id) = run_locked_reconcile_race(
        UserPreferences::default(),
        AppliedInjectionState {
            champion_id: 157,
            queue_id: QUEUE_SOLO_DUO,
            supports_runes: true,
            supports_spells: true,
            runes_injected: true,
            spells_injected: true,
            items_injected: true,
        },
    )
    .await;
    assert_eq!(
        outcome,
        FinalReconcileOutcome::Reconciled {
            champion_id: 157,
            champion_diverged: false,
            cleared_selections: false,
        }
    );
    assert_eq!(calls.as_slice(), &[(157, true, true)]);
    assert_eq!(reconciled_id, Some(157));
}

#[tokio::test]
async fn test_reconcile_returns_already_reconciled_when_runes_only_commits_before_inject_lock() {
    let runes_only_prefs = UserPreferences {
        auto_inject_runes: true,
        auto_inject_spells: false,
        auto_inject_items: false,
        ..Default::default()
    };
    let (outcome, calls, summoner_calls, reconciled_id) = run_locked_reconcile_race(
        runes_only_prefs,
        AppliedInjectionState {
            champion_id: 157,
            queue_id: QUEUE_SOLO_DUO,
            supports_runes: true,
            supports_spells: true,
            runes_injected: true,
            spells_injected: false,
            items_injected: false,
        },
    )
    .await;
    assert_eq!(outcome, FinalReconcileOutcome::AlreadyReconciled);
    assert!(calls.is_empty());
    assert_eq!(summoner_calls, 0);
    assert_eq!(reconciled_id, Some(157));
}

#[tokio::test]
async fn test_reconcile_aram_mayhem_skips_spells_when_applied_and_retries_on_failure_or_swap() {
    let mayhem_build = |champ_id: i32| ChampionBuild {
        champion_id: champ_id, champion_name: "Ahri".to_string(),
        supports_runes: false, supports_spells: true, ..Default::default()
    };
    let mayhem_state = |spells_injected: bool| ChampSelectSessionState {
        last_payload: Some(ChampSelectedPayload {
            champion_id: 103, queue_id: QUEUE_ARAM_MAYHEM, queue_mode: QueueMode::AramMayhem, locked_in: true, ..Default::default()
        }),
        last_build: Some(mayhem_build(103)),
        last_applied: Some(AppliedInjectionState {
            champion_id: 103, queue_id: QUEUE_ARAM_MAYHEM, supports_runes: false, supports_spells: true,
            runes_injected: false, spells_injected, items_injected: true,
        }),
        ui_displayed_champion_id: Some(103), ..Default::default()
    };
    let make_gw = |champ_id: i32| SpyGateway {
        session: serde_json::json!({
            "localPlayerCellId": 0, "actions": [], "myTeam": [{ "cellId": 0, "championId": champ_id }],
            "timer": { "phase": "FINALIZATION", "adjustedTimeLeftInPhase": 2000, "isInfinite": false }
        }),
        queue_id: QUEUE_ARAM_MAYHEM, build: mayhem_build(champ_id),
        reinject_calls: tokio::sync::Mutex::new(Vec::new()), cached_summoner_id: Some(42),
        summoner_calls: AtomicUsize::new(0), coordinator: None, lock_wait_entered: None,
    };
    let emitter = NoopEmitter::default();
    let lock = Arc::new(tokio::sync::Mutex::new(()));
    let q_ref = Arc::new(AtomicI32::new(QUEUE_ARAM_MAYHEM));
    let no_items = UserPreferences { auto_inject_items: false, ..Default::default() };
    let with_items = UserPreferences::default();

    let gw = make_gw(103);
    let state = Arc::new(tokio::sync::Mutex::new(mayhem_state(true)));
    assert_eq!(reconcile_final_session(&gw, &emitter, &state, &lock, &q_ref, &no_items).await.unwrap(), FinalReconcileOutcome::AlreadyReconciled);
    assert!(gw.reinject_calls.lock().await.is_empty());

    let items_only = reconcile_final_session(&gw, &emitter, &state, &lock, &q_ref, &with_items).await.unwrap();
    assert!(matches!(items_only, FinalReconcileOutcome::Reconciled { champion_id: 103, champion_diverged: false, .. }));
    assert_eq!(gw.reinject_calls.lock().await.as_slice(), &[(103, false, true)]);

    // Previous spell failure, late startup, and late champion swap all inject spells (skip_spells = false)
    let gw_fail = make_gw(103);
    reconcile_final_session(&gw_fail, &emitter, &Arc::new(tokio::sync::Mutex::new(mayhem_state(false))), &lock, &q_ref, &no_items).await.unwrap();
    assert_eq!(gw_fail.reinject_calls.lock().await.as_slice(), &[(103, false, false)]);

    let gw_late = make_gw(222);
    reconcile_final_session(&gw_late, &emitter, &Arc::new(tokio::sync::Mutex::new(ChampSelectSessionState::default())), &lock, &q_ref, &with_items).await.unwrap();
    assert_eq!(gw_late.reinject_calls.lock().await.as_slice(), &[(222, false, false)]);

    let gw_swap = make_gw(222);
    reconcile_final_session(&gw_swap, &emitter, &Arc::new(tokio::sync::Mutex::new(mayhem_state(true))), &lock, &q_ref, &with_items).await.unwrap();
    assert_eq!(gw_swap.reinject_calls.lock().await.as_slice(), &[(222, false, false)]);
}
