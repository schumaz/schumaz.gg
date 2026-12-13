use super::*;
use crate::build_provider::ChampionBuild;
use crate::models::{
    ChampSelectedPayload, LobbyPreselectSlot, QUEUE_ARAM, QUEUE_ARENA, QUEUE_ARENA_1710,
    QUEUE_PRACTICE_TOOL, QUEUE_SOLO_DUO, QUEUE_SWIFTPLAY, QueueMode,
};

fn make_build(
    champion_id: i32,
    position: &str,
    tier: &str,
    region: &str,
    supports_runes: bool,
    supports_spells: bool,
) -> ChampionBuild {
    ChampionBuild {
        champion_id,
        champion_name: format!("Champ{champion_id}"),
        active_position: position.to_string(),
        active_tier: tier.to_string(),
        active_region: region.to_string(),
        supports_runes,
        supports_spells,
        ..Default::default()
    }
}

fn make_payload(
    champion_id: i32,
    queue_id: i32,
    assigned_position: Option<&str>,
) -> ChampSelectedPayload {
    ChampSelectedPayload {
        champion_id,
        queue_id,
        queue_mode: QueueMode::from(queue_id),
        locked_in: true,
        assigned_position: assigned_position.map(str::to_string),
        is_lobby_preselect: false,
        active_slot_index: None,
        lobby_slots: Vec::new(),
    }
}

#[test]
fn reuses_active_filtered_build_in_standard_champ_select_and_practice_tool() {
    let filtered_lux = make_build(99, "support", "diamond_plus", "kr", true, true);
    let state = ChampSelectSessionState {
        last_payload: Some(make_payload(99, QUEUE_SOLO_DUO, Some("support"))),
        last_build: Some(filtered_lux.clone()),
        ..Default::default()
    };

    let (cached, fallback_pos) =
        resolve_session_build_for_manual_item_injection(&state, 99, QUEUE_SOLO_DUO);
    assert_eq!(cached.as_ref(), Some(&filtered_lux));
    assert_eq!(fallback_pos.as_deref(), Some("support"));

    // Practice Tool (-1) canonicalizes to Solo/Duo (420), so active filtered build is reused.
    let practice_state = ChampSelectSessionState {
        last_payload: Some(make_payload(99, QUEUE_PRACTICE_TOOL, Some("mid"))),
        last_build: Some(filtered_lux.clone()),
        ..Default::default()
    };
    let (practice_cached, practice_pos) =
        resolve_session_build_for_manual_item_injection(&practice_state, 99, QUEUE_SOLO_DUO);
    assert_eq!(practice_cached.as_ref(), Some(&filtered_lux));
    assert_eq!(practice_pos.as_deref(), Some("mid"));
}

#[test]
fn reuses_arena_build_across_arena_queue_variants() {
    let arena_build = make_build(103, "", "", "", false, false);
    let state = ChampSelectSessionState {
        last_payload: Some(make_payload(103, QUEUE_ARENA_1710, None)),
        last_build: Some(arena_build.clone()),
        ..Default::default()
    };

    let (cached, fallback_pos) =
        resolve_session_build_for_manual_item_injection(&state, 103, QUEUE_ARENA);
    assert_eq!(cached.as_ref(), Some(&arena_build));
    assert_eq!(fallback_pos, None);
}

#[test]
fn reuses_matching_slot_build_in_swiftplay_lobby_preselect() {
    let ahri_mid = make_build(103, "mid", "diamond_plus", "global", true, true);
    let lux_sup = make_build(99, "support", "master_plus", "kr", true, true);
    let mut state = ChampSelectSessionState {
        last_payload: Some(ChampSelectedPayload {
            champion_id: 99,
            queue_id: QUEUE_SWIFTPLAY,
            queue_mode: QueueMode::SummonersRift,
            locked_in: true,
            assigned_position: Some("support".to_string()),
            is_lobby_preselect: true,
            active_slot_index: Some(1),
            lobby_slots: vec![
                LobbyPreselectSlot {
                    slot_index: 0,
                    champion_id: 103,
                    assigned_position: Some("mid".to_string()),
                    ..Default::default()
                },
                LobbyPreselectSlot {
                    slot_index: 1,
                    champion_id: 99,
                    assigned_position: Some("support".to_string()),
                    ..Default::default()
                },
            ],
        }),
        last_build: Some(lux_sup.clone()),
        ..Default::default()
    };
    state.lobby_builds.insert(0, ahri_mid.clone());
    state.lobby_builds.insert(1, lux_sup.clone());

    let (active_cached, active_pos) =
        resolve_session_build_for_manual_item_injection(&state, 99, QUEUE_SWIFTPLAY);
    assert_eq!(active_cached.as_ref(), Some(&lux_sup));
    assert_eq!(active_pos.as_deref(), Some("support"));

    let (secondary_cached, secondary_pos) =
        resolve_session_build_for_manual_item_injection(&state, 103, QUEUE_SWIFTPLAY);
    assert_eq!(secondary_cached.as_ref(), Some(&ahri_mid));
    assert_eq!(secondary_pos.as_deref(), Some("mid"));
}

#[test]
fn rejects_incompatible_queue_champion_or_missing_session_and_preserves_fallback_position() {
    let sr_lux = make_build(99, "support", "diamond_plus", "kr", true, true);
    let state = ChampSelectSessionState {
        last_payload: Some(make_payload(99, QUEUE_SOLO_DUO, Some("support"))),
        last_build: Some(sr_lux),
        ..Default::default()
    };

    // Different queue (ARAM 450 vs active SR 420): must not reuse SR build or SR lane.
    assert_eq!(
        resolve_session_build_for_manual_item_injection(&state, 99, QUEUE_ARAM),
        (None, None)
    );

    // Different champion: must not reuse Lux build or Lux lane.
    assert_eq!(
        resolve_session_build_for_manual_item_injection(&state, 103, QUEUE_SOLO_DUO),
        (None, None)
    );

    // Active SR session with no cached build yet: preserves assigned_position for fallback fetch.
    let no_build_state = ChampSelectSessionState {
        last_payload: Some(make_payload(99, QUEUE_SOLO_DUO, Some("support"))),
        last_build: None,
        ..Default::default()
    };
    assert_eq!(
        resolve_session_build_for_manual_item_injection(&no_build_state, 99, QUEUE_SOLO_DUO),
        (None, Some("support".to_string()))
    );

    // Empty session: returns (None, None).
    assert_eq!(
        resolve_session_build_for_manual_item_injection(
            &ChampSelectSessionState::default(),
            99,
            QUEUE_SOLO_DUO
        ),
        (None, None)
    );
}
