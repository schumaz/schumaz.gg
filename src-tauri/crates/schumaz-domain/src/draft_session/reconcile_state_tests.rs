use super::*;
use crate::models::{QUEUE_ARENA, QUEUE_SOLO_DUO, QueueMode};

#[test]
fn test_arena_reconciliation_recognizes_item_only_injection() {
    let payload = ChampSelectedPayload {
        champion_id: 350,
        queue_id: QUEUE_ARENA,
        queue_mode: QueueMode::Arena,
        locked_in: true,
        assigned_position: Some("support".to_string()),
        ..Default::default()
    };
    assert_eq!(resolve_effective_build_queue_id(&payload), QUEUE_ARENA);
    assert_eq!(
        resolve_effective_build_position(&payload, QUEUE_ARENA),
        None
    );

    let arena_build = ChampionBuild {
        champion_id: 350,
        champion_name: "Yuumi".to_string(),
        supports_runes: false,
        supports_spells: false,
        ..Default::default()
    };
    assert!(build_matches_payload(&arena_build, &payload, QUEUE_ARENA));

    let mut wrong_flags_build = arena_build.clone();
    wrong_flags_build.supports_spells = true;
    assert!(!build_matches_payload(
        &wrong_flags_build,
        &payload,
        QUEUE_ARENA
    ));

    let state = ChampSelectSessionState {
        last_payload: Some(payload.clone()),
        last_build: Some(arena_build),
        last_applied: Some(AppliedInjectionState {
            champion_id: 350,
            queue_id: QUEUE_ARENA,
            supports_runes: false,
            supports_spells: false,
            runes_injected: false,
            spells_injected: false,
            items_injected: true,
        }),
        ui_displayed_champion_id: Some(350),
        reconciled_champion_id: Some(350),
        ..Default::default()
    };
    let prefs = UserPreferences::default();
    assert_eq!(
        evaluate_reconciliation_decision(&state, &payload, &prefs, QUEUE_ARENA),
        ReconciliationDecision::AlreadyReconciled
    );
    assert_eq!(
        resolve_effective_build_queue_id(&ChampSelectedPayload {
            queue_id: crate::models::QUEUE_CLASH,
            ..Default::default()
        }),
        QUEUE_SOLO_DUO
    );
    assert_eq!(
        resolve_effective_build_queue_id(&ChampSelectedPayload {
            queue_id: crate::models::QUEUE_SWIFTPLAY,
            ..Default::default()
        }),
        crate::models::QUEUE_SWIFTPLAY
    );
}

#[test]
fn test_finalization_never_reapplies_runes_when_already_applied_for_same_champion() {
    let payload = ChampSelectedPayload {
        champion_id: 157,
        queue_id: QUEUE_SOLO_DUO,
        queue_mode: QueueMode::SummonersRift,
        locked_in: true,
        assigned_position: Some("mid".to_string()),
        ..Default::default()
    };
    let build = ChampionBuild {
        champion_id: 157,
        champion_name: "Yasuo".to_string(),
        supports_runes: true,
        supports_spells: true,
        ..Default::default()
    };
    let applied = AppliedInjectionState {
        champion_id: 157,
        queue_id: QUEUE_SOLO_DUO,
        supports_runes: true,
        supports_spells: true,
        runes_injected: true,
        spells_injected: true,
        items_injected: true,
    };

    // Same champion with runes/spells/items already applied: skips runes during finalization
    let state_applied = ChampSelectSessionState {
        last_payload: Some(payload.clone()),
        last_build: Some(build.clone()),
        last_applied: Some(applied.clone()),
        ui_displayed_champion_id: Some(157),
        reconciled_champion_id: None,
        ..Default::default()
    };
    let prefs_all = UserPreferences::default();
    assert_eq!(
        evaluate_reconciliation_decision(&state_applied, &payload, &prefs_all, QUEUE_SOLO_DUO),
        ReconciliationDecision::SafetyReinject {
            need_build_fetch: false,
            skip_runes: true,
            skip_spells: true,
        }
    );

    // If only runes are enabled and they were already applied, finalization is a complete no-op
    let prefs_runes_only = UserPreferences {
        auto_inject_runes: true,
        auto_inject_spells: false,
        auto_inject_items: false,
        ..Default::default()
    };
    assert_eq!(
        evaluate_reconciliation_decision(&state_applied, &payload, &prefs_runes_only, QUEUE_SOLO_DUO),
        ReconciliationDecision::AlreadyReconciled
    );

    // Late startup or previous rune injection failure still applies runes
    let state_not_applied = ChampSelectSessionState {
        last_payload: Some(payload.clone()),
        last_build: Some(build),
        last_applied: Some(AppliedInjectionState {
            runes_injected: false,
            ..applied
        }),
        ui_displayed_champion_id: Some(157),
        reconciled_champion_id: None,
        ..Default::default()
    };
    assert_eq!(
        evaluate_reconciliation_decision(&state_not_applied, &payload, &prefs_all, QUEUE_SOLO_DUO),
        ReconciliationDecision::SafetyReinject {
            need_build_fetch: false,
            skip_runes: false,
            skip_spells: true,
        }
    );

    // Last-second champion swap applies runes for the new champion
    let swapped_payload = ChampSelectedPayload {
        champion_id: 238,
        ..payload
    };
    assert_eq!(
        evaluate_reconciliation_decision(&state_applied, &swapped_payload, &prefs_all, QUEUE_SOLO_DUO),
        ReconciliationDecision::Diverged {
            clear_previous_selections: true,
            need_build_fetch: true,
            skip_runes: false,
            skip_spells: false,
        }
    );
}

#[test]
fn test_rune_injection_failure_enables_retry_even_after_reconciled_round() {
    let payload = ChampSelectedPayload {
        champion_id: 157,
        queue_id: QUEUE_SOLO_DUO,
        queue_mode: QueueMode::SummonersRift,
        locked_in: true,
        assigned_position: Some("mid".to_string()),
        ..Default::default()
    };
    let build = ChampionBuild {
        champion_id: 157,
        champion_name: "Yasuo".to_string(),
        supports_runes: true,
        supports_spells: true,
        ..Default::default()
    };
    let state_after_failed_round = ChampSelectSessionState {
        last_payload: Some(payload.clone()),
        last_build: Some(build),
        last_applied: Some(AppliedInjectionState {
            champion_id: 157,
            queue_id: QUEUE_SOLO_DUO,
            supports_runes: true,
            supports_spells: true,
            runes_injected: false,
            spells_injected: true,
            items_injected: true,
        }),
        ui_displayed_champion_id: Some(157),
        reconciled_champion_id: Some(157),
        ..Default::default()
    };

    let prefs_all = UserPreferences::default();
    assert_eq!(
        evaluate_reconciliation_decision(
            &state_after_failed_round,
            &payload,
            &prefs_all,
            QUEUE_SOLO_DUO,
        ),
        ReconciliationDecision::SafetyReinject {
            need_build_fetch: false,
            skip_runes: false,
            skip_spells: true,
        }
    );

    let prefs_runes_only = UserPreferences {
        auto_inject_runes: true,
        auto_inject_spells: false,
        auto_inject_items: false,
        ..Default::default()
    };
    assert_eq!(
        evaluate_reconciliation_decision(
            &state_after_failed_round,
            &payload,
            &prefs_runes_only,
            QUEUE_SOLO_DUO,
        ),
        ReconciliationDecision::SafetyReinject {
            need_build_fetch: false,
            skip_runes: false,
            skip_spells: true,
        }
    );
}

#[test]
fn test_reset_session_clears_state_and_increments_epoch() {
    let mut state = ChampSelectSessionState {
        last_payload: Some(ChampSelectedPayload {
            champion_id: 157,
            queue_id: QUEUE_SOLO_DUO,
            ..Default::default()
        }),
        last_build: Some(ChampionBuild {
            champion_id: 157,
            ..Default::default()
        }),
        reconciled_champion_id: Some(157),
        ui_displayed_champion_id: Some(157),
        ..Default::default()
    };
    assert_eq!(state.session_epoch, 0);

    state.reset_session();
    assert_eq!(state.session_epoch, 1);
    assert!(state.last_payload.is_none());
    assert!(state.last_build.is_none());
    assert!(state.last_applied.is_none());
    assert!(state.reconciled_champion_id.is_none());
    assert!(state.lobby_builds.is_empty());

    state.reset_session();
    assert_eq!(state.session_epoch, 2);
}

#[test]
fn test_collect_sorted_lobby_builds_orders_by_slot_index() {
    let mut lobby_builds = HashMap::new();
    lobby_builds.insert(
        2,
        ChampionBuild {
            champion_id: 238,
            ..Default::default()
        },
    );
    lobby_builds.insert(
        0,
        ChampionBuild {
            champion_id: 103,
            ..Default::default()
        },
    );
    lobby_builds.insert(
        1,
        ChampionBuild {
            champion_id: 99,
            ..Default::default()
        },
    );

    let ordered_ids: Vec<i32> = collect_sorted_lobby_builds(&lobby_builds)
        .into_iter()
        .map(|b| b.champion_id)
        .collect();
    assert_eq!(ordered_ids, vec![103, 99, 238]);
}

#[test]
fn test_aram_mayhem_finalization_skips_spells_when_applied_and_retries_otherwise() {
    use crate::models::QUEUE_ARAM_MAYHEM;
    let payload = ChampSelectedPayload { champion_id: 103, queue_id: QUEUE_ARAM_MAYHEM, queue_mode: QueueMode::AramMayhem, locked_in: true, ..Default::default() };
    let build = ChampionBuild { champion_id: 103, champion_name: "Ahri".to_string(), supports_runes: false, supports_spells: true, ..Default::default() };
    let applied = AppliedInjectionState { champion_id: 103, queue_id: QUEUE_ARAM_MAYHEM, supports_runes: false, supports_spells: true, runes_injected: false, spells_injected: true, items_injected: true };
    let state_applied = ChampSelectSessionState {
        last_payload: Some(payload.clone()), last_build: Some(build),
        last_applied: Some(applied.clone()), ui_displayed_champion_id: Some(103), ..Default::default()
    };
    let prefs_no_items = UserPreferences { auto_inject_items: false, ..Default::default() };
    let prefs_all = UserPreferences::default();
    assert_eq!(evaluate_reconciliation_decision(&state_applied, &payload, &prefs_no_items, QUEUE_ARAM_MAYHEM), ReconciliationDecision::AlreadyReconciled);
    assert_eq!(
        evaluate_reconciliation_decision(&state_applied, &payload, &prefs_all, QUEUE_ARAM_MAYHEM),
        ReconciliationDecision::SafetyReinject { need_build_fetch: false, skip_runes: false, skip_spells: true }
    );
    let state_spell_fail = ChampSelectSessionState {
        last_applied: Some(AppliedInjectionState { spells_injected: false, ..applied }),
        reconciled_champion_id: Some(103), ..state_applied.clone()
    };
    assert_eq!(
        evaluate_reconciliation_decision(&state_spell_fail, &payload, &prefs_no_items, QUEUE_ARAM_MAYHEM),
        ReconciliationDecision::SafetyReinject { need_build_fetch: false, skip_runes: false, skip_spells: false }
    );
    assert_eq!(
        evaluate_reconciliation_decision(&ChampSelectSessionState::default(), &payload, &prefs_all, QUEUE_ARAM_MAYHEM),
        ReconciliationDecision::Diverged { clear_previous_selections: false, need_build_fetch: true, skip_runes: false, skip_spells: false }
    );
    let swapped = ChampSelectedPayload { champion_id: 222, ..payload };
    assert_eq!(
        evaluate_reconciliation_decision(&state_applied, &swapped, &prefs_all, QUEUE_ARAM_MAYHEM),
        ReconciliationDecision::Diverged { clear_previous_selections: true, need_build_fetch: true, skip_runes: false, skip_spells: false }
    );
}
