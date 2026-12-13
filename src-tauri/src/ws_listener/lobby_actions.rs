use tauri_specta::Event as SpectaEvent;

use super::lobby::extract_assigned_match_champion_id;
use super::reconcile_state::{
    ChampSelectSessionState, build_active_champ_select_snapshot, is_lobby_phase_editable,
    shared_last_gameflow_phase, shared_session_state,
};
use crate::build_provider::ChampionBuild;
use crate::models::{self, ActiveChampSelectSnapshot};
use crate::{lcu_connector::LcuConnection, lcu_injector, logging};

/// Switches the active Swiftplay/Quickplay pre-selection slot (e.g. Primary vs Secondary)
/// and emits the corresponding `ChampSelected` + `RecommendedBuild` events.
pub async fn select_lobby_preselect_slot_service(
    slot_index: u32,
    app_handle: &tauri::AppHandle,
) -> Result<Option<ActiveChampSelectSnapshot>, String> {
    let state_ref = shared_session_state();
    let phase_ref = shared_last_gameflow_phase();

    let (updated_payload, cached_build) = {
        let mut guard = state_ref.lock().await;
        let Some(ref mut payload) = guard.last_payload else {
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
        let cached = guard.lobby_builds.get(&slot_index).cloned();
        if let Some(ref b) = cached {
            guard.last_build = Some(b.clone());
        }
        (snapshot_payload, cached)
    };

    let build = if let Some(b) = cached_build {
        let still_active_slot = {
            let guard = state_ref.lock().await;
            guard
                .last_payload
                .as_ref()
                .is_some_and(|p| p.is_lobby_preselect && p.active_slot_index == Some(slot_index))
        };
        if !still_active_slot {
            return Ok(None);
        }
        b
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
        let still_active_slot = {
            let mut guard = state_ref.lock().await;
            if guard
                .last_payload
                .as_ref()
                .is_some_and(|p| p.is_lobby_preselect && p.active_slot_index == Some(slot_index))
            {
                guard.lobby_builds.insert(slot_index, fetched.clone());
                guard.last_build = Some(fetched.clone());
                true
            } else {
                false
            }
        };
        if !still_active_slot {
            return Ok(None);
        }
        fetched
    };

    logging::log_info(
        "ws.lobby",
        format!(
            "event=lobby_slot_switched slot_index={slot_index} champ_id={}",
            updated_payload.champion_id
        ),
    );
    let _ = models::ChampSelected(updated_payload).emit(app_handle);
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
mod tests {
    use super::*;
    use crate::models::{ChampSelectedPayload, LobbyPreselectSlot, QUEUE_SWIFTPLAY, QueueMode};

    fn make_slot(slot_index: u32, champion_id: i32) -> LobbyPreselectSlot {
        LobbyPreselectSlot {
            slot_index,
            champion_id,
            champion_name: format!("Champ{champion_id}"),
            champion_icon_url: String::new(),
            assigned_position: Some("mid".to_string()),
        }
    }

    fn make_build(champion_id: i32, tier: &str) -> ChampionBuild {
        ChampionBuild {
            champion_id,
            champion_name: format!("Champ{champion_id}"),
            active_tier: tier.to_string(),
            ..Default::default()
        }
    }

    fn make_lobby_payload(
        active_slot_index: Option<u32>,
        lobby_slots: Vec<LobbyPreselectSlot>,
    ) -> ChampSelectedPayload {
        let active_champ = active_slot_index
            .and_then(|idx| lobby_slots.iter().find(|s| s.slot_index == idx))
            .or_else(|| lobby_slots.first())
            .map(|s| s.champion_id)
            .unwrap_or(0);
        ChampSelectedPayload {
            champion_id: active_champ,
            queue_id: QUEUE_SWIFTPLAY,
            queue_mode: QueueMode::SummonersRift,
            locked_in: true,
            assigned_position: Some("mid".to_string()),
            is_lobby_preselect: true,
            active_slot_index,
            lobby_slots,
        }
    }

    #[test]
    fn resolve_lobby_target_slot_requires_matching_champion_id() {
        let payload = make_lobby_payload(Some(1), vec![make_slot(0, 103), make_slot(1, 99)]);
        assert_eq!(resolve_lobby_target_slot(&payload, 99), Some(1));
        assert_eq!(resolve_lobby_target_slot(&payload, 103), Some(0));
        assert_eq!(resolve_lobby_target_slot(&payload, 238), None);

        let no_active = make_lobby_payload(None, vec![make_slot(0, 103), make_slot(1, 99)]);
        assert_eq!(resolve_lobby_target_slot(&no_active, 99), Some(1));
        assert_eq!(resolve_lobby_target_slot(&no_active, 238), None);
    }

    #[test]
    fn apply_lobby_filter_update_updates_matching_slot_and_aborts_if_removed() {
        let mut state = ChampSelectSessionState {
            last_payload: Some(make_lobby_payload(
                Some(1),
                vec![make_slot(0, 103), make_slot(1, 99)],
            )),
            last_build: Some(make_build(99, "emerald_plus")),
            ..Default::default()
        };
        state.lobby_builds.insert(0, make_build(103, "emerald_plus"));
        state.lobby_builds.insert(1, make_build(99, "emerald_plus"));

        // Active slot is 1 (Lux), but filter update is for Ahri (slot 0): must update slot 0,
        // never slot 1 or `last_build`.
        let updated_ahri = make_build(103, "diamond_plus");
        let (slot_idx, builds) =
            apply_lobby_filter_update(&mut state, 103, &updated_ahri).expect("slot 0 should match");
        assert_eq!(slot_idx, 0);
        assert_eq!(builds.len(), 2);
        assert_eq!(state.lobby_builds[&0].champion_id, 103);
        assert_eq!(state.lobby_builds[&0].active_tier, "diamond_plus");
        assert_eq!(state.lobby_builds[&1].champion_id, 99);
        assert_eq!(state.lobby_builds[&1].active_tier, "emerald_plus");
        assert_eq!(state.last_build.as_ref().map(|b| b.champion_id), Some(99));
        assert_eq!(
            state.last_build.as_ref().map(|b| b.active_tier.as_str()),
            Some("emerald_plus")
        );

        // Updating active slot 1 (Lux) updates both `lobby_builds[1]` and `last_build`.
        let updated_lux = make_build(99, "master_plus");
        let (active_idx, _) =
            apply_lobby_filter_update(&mut state, 99, &updated_lux).expect("slot 1 should match");
        assert_eq!(active_idx, 1);
        assert_eq!(state.lobby_builds[&1].active_tier, "master_plus");
        assert_eq!(state.last_build.as_ref().map(|b| b.champion_id), Some(99));
        assert_eq!(
            state.last_build.as_ref().map(|b| b.active_tier.as_str()),
            Some("master_plus")
        );

        // Champion no longer in any slot: must abort without mutating state.
        let snapshot_last_build = state.last_build.clone();
        let removed_zed = make_build(238, "master_plus");
        assert!(apply_lobby_filter_update(&mut state, 238, &removed_zed).is_none());
        assert_eq!(state.lobby_builds.len(), 2);
        assert_eq!(state.lobby_builds[&0].champion_id, 103);
        assert_eq!(state.lobby_builds[&1].champion_id, 99);
        assert_eq!(
            state.last_build.as_ref().map(|b| b.champion_id),
            snapshot_last_build.as_ref().map(|b| b.champion_id)
        );
    }
}
