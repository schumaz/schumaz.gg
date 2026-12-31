use super::*;
use crate::models::{QUEUE_ARAM, QUEUE_ARAM_MAYHEM, QUEUE_ARENA, QUEUE_CLASH, QUEUE_SOLO_DUO, QueueMode};

fn sr_payload(champion_id: i32, position: Option<&str>, locked_in: bool) -> ChampSelectedPayload {
    ChampSelectedPayload {
        champion_id,
        queue_id: QUEUE_SOLO_DUO,
        queue_mode: QueueMode::SummonersRift,
        locked_in,
        assigned_position: position.map(str::to_string),
        ..Default::default()
    }
}

fn sr_build(champion_id: i32, active_position: &str) -> ChampionBuild {
    ChampionBuild {
        champion_id,
        champion_name: "Yasuo".to_string(),
        active_position: active_position.to_string(),
        supports_runes: true,
        supports_spells: true,
        ..Default::default()
    }
}

fn applied_state(champion_id: i32, queue_id: i32) -> AppliedInjectionState {
    AppliedInjectionState {
        champion_id,
        queue_id,
        supports_runes: queue_supports_runes(queue_id),
        supports_spells: queue_supports_spells(queue_id),
        runes_injected: queue_supports_runes(queue_id),
        spells_injected: queue_supports_spells(queue_id),
        items_injected: true,
    }
}

#[test]
fn test_selection_scope_changed_covers_champion_queue_and_effective_position() {
    let mid_hover = sr_payload(157, Some("mid"), false);
    let mid_locked = sr_payload(157, Some("middle"), true);
    assert!(!selection_scope_changed(&mid_hover, &mid_locked));

    let clash_mid = ChampSelectedPayload {
        queue_id: QUEUE_CLASH,
        ..mid_locked.clone()
    };
    assert!(!selection_scope_changed(&mid_locked, &clash_mid));

    // Role swap or newly assigned lane in Summoner's Rift changes scope
    let top_locked = sr_payload(157, Some("top"), true);
    assert!(selection_scope_changed(&mid_locked, &top_locked));
    assert!(selection_scope_changed(
        &sr_payload(157, None, true),
        &sr_payload(157, Some("jungle"), true)
    ));

    // Champion change and effective build queue transitions change scope
    assert!(selection_scope_changed(
        &mid_locked,
        &sr_payload(238, Some("mid"), true)
    ));
    let aram = ChampSelectedPayload {
        champion_id: 157,
        queue_id: QUEUE_ARAM,
        queue_mode: QueueMode::Aram,
        locked_in: true,
        assigned_position: None,
        ..Default::default()
    };
    let aram_mayhem = ChampSelectedPayload {
        queue_id: QUEUE_ARAM_MAYHEM,
        queue_mode: QueueMode::AramMayhem,
        ..aram.clone()
    };
    assert!(selection_scope_changed(&mid_locked, &aram));
    assert!(selection_scope_changed(&aram, &aram_mayhem));

    // Position changes in positionless queues (ARAM / Arena) do not change scope
    let aram_with_pos = ChampSelectedPayload {
        assigned_position: Some("mid".to_string()),
        ..aram.clone()
    };
    assert!(!selection_scope_changed(&aram, &aram_with_pos));

    let arena_a = ChampSelectedPayload {
        champion_id: 350,
        queue_id: QUEUE_ARENA,
        queue_mode: QueueMode::Arena,
        locked_in: true,
        assigned_position: Some("support".to_string()),
        ..Default::default()
    };
    let arena_b = ChampSelectedPayload {
        assigned_position: Some("top".to_string()),
        ..arena_a.clone()
    };
    assert!(!selection_scope_changed(&arena_a, &arena_b));
}

#[test]
fn test_record_processed_invalidates_cached_state_on_queue_or_position_change() {
    let mid_payload = sr_payload(157, Some("mid"), false);
    let mut state = ChampSelectSessionState {
        last_payload: Some(mid_payload),
        last_build: Some(sr_build(157, "mid")),
        last_applied: Some(applied_state(157, QUEUE_SOLO_DUO)),
        ui_displayed_champion_id: Some(157),
        reconciled_champion_id: Some(157),
        ..Default::default()
    };

    // Locking in the same champion/queue/lane keeps cached build and injection state
    state.record_processed(sr_payload(157, Some("middle"), true));
    assert!(state.last_build.is_some());
    assert!(state.last_applied.is_some());
    assert_eq!(state.reconciled_champion_id, Some(157));

    // Role swap invalidates build, applied state, and reconciled marker
    state.record_processed(sr_payload(157, Some("top"), true));
    assert!(state.last_build.is_none());
    assert!(state.last_applied.is_none());
    assert_eq!(state.reconciled_champion_id, None);
    assert_eq!(
        state
            .last_payload
            .as_ref()
            .and_then(|p| p.assigned_position.as_deref()),
        Some("top")
    );

    // Repopulate state, then switch effective build queue (Solo/Duo -> ARAM)
    state.last_build = Some(sr_build(157, "top"));
    state.last_applied = Some(applied_state(157, QUEUE_SOLO_DUO));
    state.reconciled_champion_id = Some(157);

    let aram_payload = ChampSelectedPayload {
        champion_id: 157,
        queue_id: QUEUE_ARAM,
        queue_mode: QueueMode::Aram,
        locked_in: true,
        assigned_position: None,
        ..Default::default()
    };
    state.record_processed(aram_payload);
    assert!(state.last_build.is_none());
    assert!(state.last_applied.is_none());
    assert_eq!(state.reconciled_champion_id, None);
    assert_eq!(
        state.last_payload.as_ref().map(|p| p.queue_id),
        Some(QUEUE_ARAM)
    );
}

#[test]
fn test_build_matches_payload_checks_position_mode_and_preserves_manual_sr_override() {
    let laned_sr_build = sr_build(157, "mid");
    let aram_build = sr_build(157, "");
    let aram_payload = ChampSelectedPayload {
        champion_id: 157,
        queue_id: QUEUE_ARAM,
        queue_mode: QueueMode::Aram,
        locked_in: true,
        assigned_position: None,
        ..Default::default()
    };

    // An SR build with an active lane must not match ARAM even though both support runes/spells
    assert!(!build_matches_payload(
        &laned_sr_build,
        &aram_payload,
        QUEUE_ARAM
    ));
    assert!(build_matches_payload(
        &aram_build,
        &aram_payload,
        QUEUE_ARAM
    ));

    // A manual SR lane override ("mid" build while LCU still assigns "support") stays valid
    let support_payload = sr_payload(157, Some("support"), true);
    assert!(build_matches_payload(
        &laned_sr_build,
        &support_payload,
        QUEUE_SOLO_DUO
    ));
}

#[test]
fn test_reconciliation_diverges_and_invalidates_on_role_swap_or_queue_change() {
    let prefs = UserPreferences::default();
    let mid_payload = sr_payload(157, Some("mid"), true);
    let mid_state = ChampSelectSessionState {
        last_payload: Some(mid_payload.clone()),
        last_build: Some(sr_build(157, "mid")),
        last_applied: Some(applied_state(157, QUEUE_SOLO_DUO)),
        ui_displayed_champion_id: Some(157),
        reconciled_champion_id: Some(157),
        ..Default::default()
    };

    // Unseen LCU role swap ("mid" -> "top") must diverge, fetch top build, and re-inject runes
    let top_payload = sr_payload(157, Some("top"), true);
    assert_eq!(
        evaluate_reconciliation_decision(&mid_state, &top_payload, &prefs, QUEUE_SOLO_DUO),
        ReconciliationDecision::Diverged {
            clear_previous_selections: true,
            need_build_fetch: true,
            skip_runes: false,
            skip_spells: false,
        }
    );

    // Unseen queue change (Solo/Duo -> ARAM and ARAM -> Solo/Duo) with same champion must diverge
    let aram_payload = ChampSelectedPayload {
        champion_id: 157,
        queue_id: QUEUE_ARAM,
        queue_mode: QueueMode::Aram,
        locked_in: true,
        assigned_position: None,
        ..Default::default()
    };
    assert_eq!(
        evaluate_reconciliation_decision(&mid_state, &aram_payload, &prefs, QUEUE_ARAM),
        ReconciliationDecision::Diverged {
            clear_previous_selections: true,
            need_build_fetch: true,
            skip_runes: false,
            skip_spells: false,
        }
    );

    let aram_state = ChampSelectSessionState {
        last_payload: Some(aram_payload),
        last_build: Some(sr_build(157, "")),
        last_applied: Some(applied_state(157, QUEUE_ARAM)),
        ui_displayed_champion_id: Some(157),
        reconciled_champion_id: Some(157),
        ..Default::default()
    };
    assert_eq!(
        evaluate_reconciliation_decision(&aram_state, &mid_payload, &prefs, QUEUE_SOLO_DUO),
        ReconciliationDecision::Diverged {
            clear_previous_selections: true,
            need_build_fetch: true,
            skip_runes: false,
            skip_spells: false,
        }
    );

    // Manual lane filter override without LCU role swap preserves applied state through finalization
    let support_payload = sr_payload(157, Some("support"), true);
    let manual_override_state = ChampSelectSessionState {
        last_payload: Some(support_payload.clone()),
        last_build: Some(sr_build(157, "mid")),
        last_applied: Some(applied_state(157, QUEUE_SOLO_DUO)),
        ui_displayed_champion_id: Some(157),
        reconciled_champion_id: Some(157),
        ..Default::default()
    };
    assert_eq!(
        evaluate_reconciliation_decision(
            &manual_override_state,
            &support_payload,
            &prefs,
            QUEUE_SOLO_DUO,
        ),
        ReconciliationDecision::AlreadyReconciled
    );
}
