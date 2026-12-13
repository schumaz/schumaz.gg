mod gateway;
mod target;

use std::sync::Arc;
use std::sync::atomic::AtomicU64;
use tokio::sync::Mutex;

pub(crate) use gateway::FilterReinjectGateway;
use gateway::LiveFilterReinjectGateway;
pub(crate) use target::ActiveFilterTarget;
use target::{
    read_active_target, resolve_active_filter_target, should_clear_selections_for_filter_update,
};

use super::coordinator::ChampSelectCoordinator;
use super::extract::{QUEUE_ARAM, QUEUE_ARAM_MAYHEM, QUEUE_SOLO_DUO, is_arena_queue};
use super::reconcile_state::{
    ChampSelectSessionState, shared_coordinator, shared_last_gameflow_phase, shared_session_state,
};
use crate::build_provider::ChampionBuild;
use crate::models::canonical_build_queue_id;

#[allow(clippy::too_many_arguments)]
pub(crate) async fn run_filter_reinject_with_gateway<G: FilterReinjectGateway>(
    gateway: &G,
    champion_id: i32,
    queue_id: Option<i32>,
    position: Option<&str>,
    tier: Option<&str>,
    region: Option<&str>,
    patch: Option<&str>,
    state_ref: &Arc<Mutex<ChampSelectSessionState>>,
    phase_ref: &Arc<Mutex<String>>,
    coordinator: &ChampSelectCoordinator,
) -> Result<ChampionBuild, String> {
    let q_id = canonical_build_queue_id(queue_id.unwrap_or(QUEUE_SOLO_DUO));
    let no_position_mode = q_id == QUEUE_ARAM || q_id == QUEUE_ARAM_MAYHEM || is_arena_queue(q_id);
    let effective_position = if no_position_mode { None } else { position };

    let (initial_target, filters_changed) = {
        let phase = phase_ref.lock().await.clone();
        let state = state_ref.lock().await;
        let target = resolve_active_filter_target(&state, &phase, champion_id);
        let changed = should_clear_selections_for_filter_update(
            &state, champion_id, effective_position, tier, region, patch,
        );
        (target, changed)
    };

    let claimed_seq = if initial_target.is_some() {
        let seq = coordinator.claim_next_seq().await;
        gateway.set_claimed_seq(Some(seq));
        if filters_changed {
            gateway.clear_champion_selection(champion_id);
        }
        Some(seq)
    } else {
        None
    };

    let (build_res, summoner_id) = tokio::join!(
        gateway.fetch_build(champion_id, q_id, effective_position, tier, region, patch),
        async {
            if claimed_seq.is_some() {
                gateway.resolve_summoner_id().await
            } else {
                None
            }
        }
    );
    let build = build_res?;

    let Some(my_seq) = claimed_seq else {
        return Ok(build);
    };
    if !coordinator.is_current(my_seq) {
        return Ok(build);
    }

    let _inject_guard = coordinator.lock_injection().await;
    if !coordinator.is_current(my_seq) {
        return Ok(build);
    }

    let Some(active_target) = read_active_target(state_ref, phase_ref, champion_id).await else {
        return Ok(build);
    };

    if !coordinator.is_current(my_seq) {
        return Ok(build);
    }

    match active_target {
        ActiveFilterTarget::LobbyPreselect { is_active_slot } => {
            if is_active_slot {
                gateway.emit_recommended_build(build.clone());
            }
            let _ = gateway
                .reinject_lobby_filter_update(champion_id, &build, summoner_id)
                .await;
        }
        ActiveFilterTarget::StandardChampSelect => {
            gateway.emit_recommended_build(build.clone());
            if let Some((report, _applied)) =
                gateway.inject_standard_build(q_id, &build, summoner_id).await
            {
                gateway.emit_build_injected(report);
            }
        }
    }

    Ok(build)
}

/// Refreshes the build with updated user filters, emits the build event, and re-injects
/// serialized through `ChampSelectCoordinator` only while the session remains active and current.
pub async fn update_build_filters_and_reinject(
    champion_id: i32,
    queue_id: Option<i32>,
    position: Option<String>,
    tier: Option<String>,
    region: Option<String>,
    patch: Option<String>,
    app_handle: &tauri::AppHandle,
) -> Result<ChampionBuild, String> {
    let state_ref = shared_session_state();
    let phase_ref = shared_last_gameflow_phase();
    let coordinator = shared_coordinator();
    let gateway = LiveFilterReinjectGateway {
        app_handle,
        coordinator: &coordinator,
        claimed_seq: AtomicU64::new(0),
        state_ref: &state_ref,
        phase_ref: &phase_ref,
    };

    run_filter_reinject_with_gateway(
        &gateway, champion_id, queue_id, position.as_deref(), tier.as_deref(),
        region.as_deref(), patch.as_deref(), &state_ref, &phase_ref, &coordinator,
    )
    .await
}

#[cfg(test)]
#[path = "filter_reinject_tests.rs"]
mod tests;
