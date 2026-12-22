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

#[test]
fn prepare_lobby_slot_selection_clears_last_build_on_cache_miss_or_mismatch() {
    let mut state = ChampSelectSessionState {
        last_payload: Some(make_lobby_payload(
            Some(0),
            vec![make_slot(0, 103), make_slot(1, 99)],
        )),
        last_build: Some(make_build(103, "emerald_plus")),
        ..Default::default()
    };
    // Stale cached build for slot 1 belongs to Ahri (103), not Lux (99).
    state.lobby_builds.insert(1, make_build(103, "emerald_plus"));

    let (expected_payload, cached) = prepare_lobby_slot_selection(&mut state, 1)
        .expect("slot 1 should be selectable")
        .expect("active lobby session should return snapshot");
    assert_eq!(expected_payload.active_slot_index, Some(1));
    assert_eq!(expected_payload.champion_id, 99);
    assert!(cached.is_none());
    assert!(state.last_build.is_none());
}

#[test]
fn commit_selected_lobby_slot_build_aborts_on_same_slot_champion_or_position_change() {
    let mut state = ChampSelectSessionState {
        last_payload: Some(make_lobby_payload(
            Some(0),
            vec![make_slot(0, 103), make_slot(1, 99)],
        )),
        last_build: Some(make_build(103, "emerald_plus")),
        ..Default::default()
    };

    let (expected, _) = prepare_lobby_slot_selection(&mut state, 1)
        .expect("slot 1 should exist")
        .expect("active lobby should prepare");
    let fetched_lux = make_build(99, "diamond_plus");

    // 1. Champion changed on the same slot_index during await -> must abort without mutating state.
    if let Some(ref mut p) = state.last_payload {
        p.champion_id = 238;
        p.lobby_slots[1].champion_id = 238;
    }
    assert!(commit_selected_lobby_slot_build(&mut state, 1, &expected, &fetched_lux).is_none());
    assert!(!state.lobby_builds.contains_key(&1));
    assert!(state.last_build.is_none());

    // 2. Assigned position changed on the same slot_index and champion -> must abort.
    if let Some(ref mut p) = state.last_payload {
        p.champion_id = 99;
        p.lobby_slots[1].champion_id = 99;
        p.assigned_position = Some("support".to_string());
        p.lobby_slots[1].assigned_position = Some("support".to_string());
    }
    assert!(commit_selected_lobby_slot_build(&mut state, 1, &expected, &fetched_lux).is_none());
    assert!(!state.lobby_builds.contains_key(&1));
    assert!(state.last_build.is_none());

    // 3. Matching slot, champion, and assigned position -> commits cleanly.
    if let Some(ref mut p) = state.last_payload {
        p.assigned_position = Some("mid".to_string());
        p.lobby_slots[1].assigned_position = Some("mid".to_string());
    }
    let committed = commit_selected_lobby_slot_build(&mut state, 1, &expected, &fetched_lux)
        .expect("matching live slot should commit");
    assert_eq!(committed.champion_id, 99);
    assert_eq!(state.lobby_builds[&1].active_tier, "diamond_plus");
    assert_eq!(state.last_build.as_ref().map(|b| b.champion_id), Some(99));
}
