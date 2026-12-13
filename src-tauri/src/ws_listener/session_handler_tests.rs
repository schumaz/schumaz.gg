use super::*;
use crate::models::{QUEUE_ARAM, QUEUE_SOLO_DUO};

fn sample_state(champion_id: i32, queue_id: i32, is_lobby_preselect: bool) -> ChampSelectSessionState {
    ChampSelectSessionState {
        last_payload: Some(ChampSelectedPayload {
            champion_id,
            queue_id,
            queue_mode: if queue_id == QUEUE_ARAM {
                QueueMode::Aram
            } else {
                QueueMode::SummonersRift
            },
            locked_in: true,
            is_lobby_preselect,
            ..Default::default()
        }),
        ..Default::default()
    }
}

#[test]
fn test_can_proceed_initial_injection_blocks_reconciled_and_mismatched_sessions() {
    let mut state = sample_state(157, QUEUE_SOLO_DUO, false);
    assert!(can_proceed_initial_injection(&state, 157, QUEUE_SOLO_DUO));

    // Finalization reconciliation already handled this champion -> late initial inject must back off
    state.reconciled_champion_id = Some(157);
    assert!(!can_proceed_initial_injection(&state, 157, QUEUE_SOLO_DUO));

    // Champion or effective queue mismatch -> stale task must back off
    state.reconciled_champion_id = None;
    assert!(!can_proceed_initial_injection(&state, 222, QUEUE_SOLO_DUO));
    assert!(!can_proceed_initial_injection(&state, 157, QUEUE_ARAM));

    // Lobby preselect or ended session -> Champ Select initial injection must back off
    let lobby_state = sample_state(157, QUEUE_SOLO_DUO, true);
    assert!(!can_proceed_initial_injection(&lobby_state, 157, QUEUE_SOLO_DUO));
    assert!(!can_proceed_initial_injection(
        &ChampSelectSessionState::default(),
        157,
        QUEUE_SOLO_DUO
    ));
}
