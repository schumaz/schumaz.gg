use std::sync::Arc;
use tokio::sync::Mutex;

use crate::ws_listener::gameflow::is_in_game_phase;
use crate::ws_listener::lobby_actions::resolve_lobby_target_slot;
use crate::ws_listener::reconcile_state::ChampSelectSessionState;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum ActiveFilterTarget {
    StandardChampSelect,
    LobbyPreselect { is_active_slot: bool },
}

pub(crate) fn resolve_active_filter_target(
    state: &ChampSelectSessionState,
    phase: &str,
    champion_id: i32,
) -> Option<ActiveFilterTarget> {
    if is_in_game_phase(phase) {
        return None;
    }
    let payload = state.last_payload.as_ref()?;
    if payload.is_lobby_preselect {
        let target_slot = resolve_lobby_target_slot(payload, champion_id)?;
        let is_active_slot = Some(target_slot) == payload.active_slot_index;
        Some(ActiveFilterTarget::LobbyPreselect { is_active_slot })
    } else if payload.champion_id == champion_id {
        Some(ActiveFilterTarget::StandardChampSelect)
    } else {
        None
    }
}

fn state_position_differs(
    state: &ChampSelectSessionState,
    champion_id: i32,
    effective_position: Option<&str>,
) -> bool {
    let Some(pos) = effective_position.map(str::trim).filter(|p| !p.is_empty()) else {
        return false;
    };
    if let Some(build) = state.last_build.as_ref().filter(|b| b.champion_id == champion_id) {
        let build_pos = build.active_position.trim();
        if !build_pos.is_empty() {
            return !build_pos.eq_ignore_ascii_case(pos);
        }
    }
    if let Some(payload) = state.last_payload.as_ref().filter(|p| p.champion_id == champion_id)
        && let Some(assigned) =
            payload.assigned_position.as_deref().map(str::trim).filter(|p| !p.is_empty())
    {
        return !assigned.eq_ignore_ascii_case(pos);
    }
    false
}

pub(crate) fn should_clear_selections_for_filter_update(
    state: &ChampSelectSessionState,
    champion_id: i32,
    effective_position: Option<&str>,
    tier: Option<&str>,
    region: Option<&str>,
    patch: Option<&str>,
) -> bool {
    tier.is_some()
        || region.is_some()
        || patch.is_some()
        || state_position_differs(state, champion_id, effective_position)
}

pub(crate) async fn read_active_target(
    state_ref: &Arc<Mutex<ChampSelectSessionState>>,
    phase_ref: &Arc<Mutex<String>>,
    champion_id: i32,
) -> Option<ActiveFilterTarget> {
    let phase = phase_ref.lock().await.clone();
    let state = state_ref.lock().await;
    resolve_active_filter_target(&state, &phase, champion_id)
}

pub(crate) async fn is_standard_target_still_active(
    state_ref: &Arc<Mutex<ChampSelectSessionState>>,
    phase_ref: &Arc<Mutex<String>>,
    champion_id: i32,
) -> bool {
    read_active_target(state_ref, phase_ref, champion_id).await
        == Some(ActiveFilterTarget::StandardChampSelect)
}
