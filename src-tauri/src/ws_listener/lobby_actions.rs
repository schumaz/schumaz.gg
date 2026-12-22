use tauri_specta::Event as SpectaEvent;

use super::lobby::extract_assigned_match_champion_id;
use super::reconcile_state::{
    ChampSelectSessionState, build_active_champ_select_snapshot, is_lobby_phase_editable,
    shared_last_gameflow_phase, shared_session_state,
};
use crate::build_provider::ChampionBuild;
use crate::models::{self, ActiveChampSelectSnapshot};
use crate::{lcu_connector::LcuConnection, lcu_injector, logging};

pub(crate) fn is_matching_active_lobby_slot(
    live_payload: &models::ChampSelectedPayload,
    slot_index: u32,
    expected: &models::ChampSelectedPayload,
) -> bool {
    live_payload.is_lobby_preselect
        && live_payload.queue_id == expected.queue_id
        && live_payload.active_slot_index == Some(slot_index)
        && live_payload.champion_id == expected.champion_id
        && live_payload.assigned_position == expected.assigned_position
}

pub(crate) fn prepare_lobby_slot_selection(
    state: &mut ChampSelectSessionState,
    slot_index: u32,
) -> Result<Option<(models::ChampSelectedPayload, Option<ChampionBuild>)>, String> {
    let Some(ref mut payload) = state.last_payload else {
        return Ok(None);
    };
    if !payload.is_lobby_preselect {
        return Ok(None);
    }
    let Some(target) = payload
        .lobby_slots
        .iter()
        .find(|s| s.slot_index == slot_index)
        .cloned()
    else {
        return Err(format!("Lobby slot {slot_index} is empty or unavailable"));
    };
    payload.active_slot_index = Some(slot_index);
    payload.champion_id = target.champion_id;
    payload.assigned_position = target.assigned_position;
    let snapshot_payload = payload.clone();
    let cached = state
        .lobby_builds
        .get(&slot_index)
        .filter(|b| b.champion_id == target.champion_id)
        .cloned();
    state.last_build = cached.clone();
    Ok(Some((snapshot_payload, cached)))
}

pub(crate) fn commit_selected_lobby_slot_build(
    state: &mut ChampSelectSessionState,
    slot_index: u32,
    expected_payload: &models::ChampSelectedPayload,
    fetched: &ChampionBuild,
) -> Option<models::ChampSelectedPayload> {
    let live_payload = state
        .last_payload
        .as_ref()
        .filter(|p| is_matching_active_lobby_slot(p, slot_index, expected_payload))
        .cloned()?;
    state.lobby_builds.insert(slot_index, fetched.clone());
    state.last_build = Some(fetched.clone());
    Some(live_payload)
}

/// Switches the active Swiftplay/Quickplay pre-selection slot (e.g. Primary vs Secondary)
/// and emits the corresponding `ChampSelected` + `RecommendedBuild` events.
pub async fn select_lobby_preselect_slot_service(
    slot_index: u32,
    app_handle: &tauri::AppHandle,
) -> Result<Option<ActiveChampSelectSnapshot>, String> {
    let state_ref = shared_session_state();
    let phase_ref = shared_last_gameflow_phase();

    let Some((updated_payload, cached_build)) = ({
        let mut guard = state_ref.lock().await;
        prepare_lobby_slot_selection(&mut guard, slot_index)?
    }) else {
        return Ok(None);
    };

    let (emit_payload, build) = if let Some(b) = cached_build {
        let live_payload = {
            let guard = state_ref.lock().await;
            guard
                .last_payload
                .as_ref()
                .filter(|p| is_matching_active_lobby_slot(p, slot_index, &updated_payload))
                .cloned()
        };
        let Some(live_payload) = live_payload else {
            return Ok(None);
        };
        (live_payload, b)
    } else {
        let client = crate::build_provider::shared_http_client();
        let fetched = crate::build_provider::get_recommended_build_with_filters(
            client,
            updated_payload.champion_id,
            updated_payload.queue_id,
            updated_payload.assigned_position.as_deref(),
            None,
            None,
            None,
        )
        .await?;
        let live_payload = {
            let mut guard = state_ref.lock().await;
            commit_selected_lobby_slot_build(&mut guard, slot_index, &updated_payload, &fetched)
        };
        let Some(live_payload) = live_payload else {
            return Ok(None);
        };
        (live_payload, fetched)
    };

    logging::log_info(
        "ws.lobby",
        format!(
            "event=lobby_slot_switched slot_index={slot_index} champ_id={}",
            emit_payload.champion_id
        ),
    );
    let _ = models::ChampSelected(emit_payload).emit(app_handle);
    let _ = models::RecommendedBuild(build).emit(app_handle);

    let phase = phase_ref.lock().await.clone();
    let guard = state_ref.lock().await;
    Ok(Some(build_active_champ_select_snapshot(&phase, &guard)))
}

/// Auto-switches the displayed build when a Swiftplay match starts (`GameStart`/`InProgress`)
/// and Riot assigned the player's Secondary champion instead of the currently focused slot.
pub(crate) async fn sync_swiftplay_assigned_champion_on_match_start(handle: tauri::AppHandle) {
    let (active_slot, slots) = {
        let state_ref = shared_session_state();
        let guard = state_ref.lock().await;
        let Some(ref p) = guard.last_payload else {
            return;
        };
        if !p.is_lobby_preselect || p.lobby_slots.len() <= 1 {
            return;
        }
        (p.active_slot_index, p.lobby_slots.clone())
    };

    let Ok(conn) = LcuConnection::connect_async().await else {
        return;
    };
    let Ok((summoner, puuid)) = conn.get_current_summoner_with_puuid().await else {
        return;
    };
    let Ok(Some(session_json)) = conn.get_gameflow_session().await else {
        return;
    };
    let Some(assigned_champ_id) =
        extract_assigned_match_champion_id(&session_json, summoner.summoner_id, puuid.as_deref())
    else {
        return;
    };
    if let Some(matched) = slots.iter().find(|s| s.champion_id == assigned_champ_id)
        && active_slot != Some(matched.slot_index)
    {
        let _ = select_lobby_preselect_slot_service(matched.slot_index, &handle).await;
    }
}

/// Resolves the Swiftplay/Quickplay lobby slot currently holding `champion_id`.
/// Prefers `active_slot_index` only when that slot still matches `champion_id`,
/// returning `None` if the champion is no longer present in any slot.
pub(crate) fn resolve_lobby_target_slot(
    payload: &models::ChampSelectedPayload,
    champion_id: i32,
) -> Option<u32> {
    payload
        .active_slot_index
        .and_then(|active_idx| {
            payload
                .lobby_slots
                .iter()
                .find(|slot| slot.slot_index == active_idx && slot.champion_id == champion_id)
                .map(|slot| slot.slot_index)
        })
        .or_else(|| {
            payload
                .lobby_slots
                .iter()
                .find(|slot| slot.champion_id == champion_id)
                .map(|slot| slot.slot_index)
        })
}

pub(crate) fn apply_lobby_filter_update(
    state: &mut ChampSelectSessionState,
    champion_id: i32,
    build: &ChampionBuild,
) -> Option<(u32, Vec<(u32, ChampionBuild)>)> {
    let payload = state.last_payload.as_ref()?;
    if !payload.is_lobby_preselect {
        return None;
    }
    let target_slot = resolve_lobby_target_slot(payload, champion_id)?;
    let is_active_slot = Some(target_slot) == payload.active_slot_index;
    state.lobby_builds.insert(target_slot, build.clone());
    if is_active_slot {
        state.last_build = Some(build.clone());
    }
    let mut builds: Vec<(u32, ChampionBuild)> = state
        .lobby_builds
        .iter()
        .map(|(k, v)| (*k, v.clone()))
        .collect();
    builds.sort_by_key(|(k, _)| *k);
    Some((target_slot, builds))
}

/// Re-injects an active Swiftplay/Quickplay slot after UI filter changes (`tier`/`position`/`region`/`patch`)
/// while keeping the companion slot's shop item set and `playerSlots` intact.
pub(crate) async fn reinject_active_lobby_filter_update(
    champion_id: i32,
    build: &ChampionBuild,
    summoner_id: Option<u64>,
    app_handle: &tauri::AppHandle,
) -> bool {
    let state_ref = shared_session_state();
    let (slot_idx, slot_builds) = {
        let mut guard = state_ref.lock().await;
        let is_lobby = guard
            .last_payload
            .as_ref()
            .is_some_and(|payload| payload.is_lobby_preselect);
        let Some(applied) = apply_lobby_filter_update(&mut guard, champion_id, build) else {
            if is_lobby {
                logging::log_info(
                    "ws.lobby",
                    format!(
                        "event=lobby_filter_reinject_aborted champ_id={champion_id} reason=champion_not_in_slots"
                    ),
                );
            }
            return false;
        };
        applied
    };

    if let Some(summoner_id) = summoner_id
        && let Ok(conn) = LcuConnection::connect_async().await
    {
        let phase = shared_last_gameflow_phase().lock().await.clone();
        let report = lcu_injector::inject_lobby_preselect_builds(
            &conn,
            summoner_id,
            slot_idx,
            &slot_builds,
            is_lobby_phase_editable(&phase),
        )
        .await;
        let _ = models::BuildInjected(report).emit(app_handle);
    }
    true
}

#[cfg(test)]
#[path = "lobby_actions_tests.rs"]
mod tests;
