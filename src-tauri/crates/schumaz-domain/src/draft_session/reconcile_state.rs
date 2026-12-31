use std::collections::HashMap;

mod shared;
pub use shared::*;

use super::extract::{
    ChampSelectedPayload, QUEUE_ARAM, QUEUE_ARAM_MAYHEM, canonical_build_queue_id,
    is_arena_queue, normalize_position, queue_supports_runes, queue_supports_spells,
};
use crate::build_provider::ChampionBuild;
use crate::lcu_injector::{AppliedInjectionState, UserPreferences};
use crate::models::ActiveChampSelectSnapshot;

/// Holds the backend's latest processed, built, injected, and UI-displayed state for Champ Select
/// or Swiftplay/Quickplay Lobby pre-selection.
#[derive(Debug, Clone, Default)]
pub struct ChampSelectSessionState {
    pub last_payload: Option<ChampSelectedPayload>,
    pub last_build: Option<ChampionBuild>,
    pub last_applied: Option<AppliedInjectionState>,
    pub ui_displayed_champion_id: Option<i32>,
    pub reconciled_champion_id: Option<i32>,
    pub lobby_builds: HashMap<u32, ChampionBuild>,
    pub session_epoch: u64,
}

impl ChampSelectSessionState {
    pub fn reset_session(&mut self) {
        self.last_payload = None;
        self.last_build = None;
        self.last_applied = None;
        self.reconciled_champion_id = None;
        self.lobby_builds.clear();
        self.session_epoch = self.session_epoch.wrapping_add(1);
    }

    pub fn record_processed(&mut self, payload: ChampSelectedPayload) {
        let scope_changed = self
            .last_payload
            .as_ref()
            .is_some_and(|prev| selection_scope_changed(prev, &payload));
        if scope_changed {
            self.last_build = None;
            self.last_applied = None;
            self.reconciled_champion_id = None;
        }
        self.last_payload = Some(payload);
    }

    pub fn record_build_and_applied(
        &mut self,
        build: ChampionBuild,
        applied: AppliedInjectionState,
    ) {
        self.last_build = Some(build);
        self.last_applied = Some(applied);
    }
}

/// Returns `true` when an IPC bootstrap snapshot request should probe LCU on demand
/// because no gameflow phase has been recorded yet or active selection has no cached payload yet.
pub fn should_probe_lcu_for_snapshot(phase: &str, state: &ChampSelectSessionState) -> bool {
    let trimmed = phase.trim();
    trimmed.is_empty()
        || (matches!(trimmed, "ChampSelect" | "Lobby" | "Matchmaking" | "ReadyCheck")
            && state.last_payload.is_none())
}

pub fn is_lobby_phase_editable(phase: &str) -> bool {
    !matches!(
        phase.trim(),
        "Matchmaking" | "ReadyCheck" | "GameStart" | "InProgress" | "Reconnect"
    )
}

pub async fn active_lobby_preselect_context() -> Option<(u32, i32, bool)> {
    let payload = shared_session_state().lock().await.last_payload.clone()?;
    if !payload.is_lobby_preselect {
        return None;
    }
    let phase = shared_last_gameflow_phase().lock().await.clone();
    Some((
        payload.active_slot_index.unwrap_or(0),
        payload.champion_id,
        is_lobby_phase_editable(&phase),
    ))
}

pub fn collect_sorted_lobby_builds(
    lobby_builds: &HashMap<u32, ChampionBuild>,
) -> Vec<ChampionBuild> {
    let mut entries: Vec<(u32, &ChampionBuild)> = lobby_builds
        .iter()
        .map(|(&slot_idx, build)| (slot_idx, build))
        .collect();
    entries.sort_by_key(|(slot_idx, _)| *slot_idx);
    entries.into_iter().map(|(_, build)| build.clone()).collect()
}

pub async fn get_cached_lobby_builds_for_merge() -> Option<Vec<ChampionBuild>> {
    let state = shared_session_state();
    let guard = state.lock().await;
    if !guard.last_payload.as_ref().is_some_and(|p| p.is_lobby_preselect)
        || guard.lobby_builds.is_empty()
    {
        return None;
    }
    Some(collect_sorted_lobby_builds(&guard.lobby_builds))
}

/// Builds an `ActiveChampSelectSnapshot` from in-memory session state and gameflow phase,
/// including `last_build` only when compatible with `last_payload` via `build_matches_payload`.
pub fn build_active_champ_select_snapshot(
    phase: &str,
    state: &ChampSelectSessionState,
) -> ActiveChampSelectSnapshot {
    let trimmed = phase.trim();
    let gameflow_phase = if trimmed.is_empty() {
        None
    } else {
        Some(trimmed.to_string())
    };
    let champ_selected = state.last_payload.clone();
    let build = champ_selected.as_ref().and_then(|payload| {
        let build_q_id = resolve_effective_build_queue_id(payload);
        state
            .last_build
            .as_ref()
            .filter(|b| build_matches_payload(b, payload, build_q_id))
            .cloned()
    });

    ActiveChampSelectSnapshot {
        gameflow_phase,
        champ_selected,
        build,
    }
}

/// Updates the champion ID currently displayed in the frontend UI.
pub async fn set_ui_displayed_champion(champion_id: Option<i32>) {
    let state = shared_session_state();
    let mut guard = state.lock().await;
    guard.ui_displayed_champion_id = champion_id;
}

/// Updates the cached build and applied injection state when filters change via IPC command.
pub async fn record_filter_updated_build(build: ChampionBuild, applied: AppliedInjectionState) {
    let state = shared_session_state();
    let mut guard = state.lock().await;
    if guard
        .last_payload
        .as_ref()
        .is_some_and(|p| p.champion_id == build.champion_id)
    {
        guard.last_build = Some(build);
        guard.last_applied = Some(applied);
    }
}

pub fn resolve_effective_build_queue_id(payload: &ChampSelectedPayload) -> i32 {
    canonical_build_queue_id(payload.queue_id)
}

fn queue_uses_position(build_queue_id: i32) -> bool {
    !(build_queue_id == QUEUE_ARAM
        || build_queue_id == QUEUE_ARAM_MAYHEM
        || is_arena_queue(build_queue_id))
}

fn normalize_effective_position(position: Option<&str>) -> Option<String> {
    let trimmed = position?.trim();
    if trimmed.is_empty() {
        return None;
    }
    normalize_position(trimmed).or_else(|| Some(trimmed.to_ascii_lowercase()))
}

pub fn resolve_effective_build_position(
    payload: &ChampSelectedPayload,
    build_queue_id: i32,
) -> Option<String> {
    if !queue_uses_position(build_queue_id) {
        None
    } else {
        normalize_effective_position(payload.assigned_position.as_deref())
    }
}

/// Returns `true` when the build-relevant draft scope changed between `prev` and `next`,
/// evaluated against an explicit effective `next_build_queue_id`.
pub fn selection_scope_changed_for_queue(
    prev: &ChampSelectedPayload,
    next: &ChampSelectedPayload,
    next_build_queue_id: i32,
) -> bool {
    let prev_queue_id = resolve_effective_build_queue_id(prev);
    prev.champion_id != next.champion_id
        || prev_queue_id != next_build_queue_id
        || resolve_effective_build_position(prev, prev_queue_id)
            != resolve_effective_build_position(next, next_build_queue_id)
}

/// Returns `true` when the build-relevant draft scope changed between two payloads
/// (champion, effective build queue, or effective assigned lane/position).
pub fn selection_scope_changed(
    prev: &ChampSelectedPayload,
    next: &ChampSelectedPayload,
) -> bool {
    selection_scope_changed_for_queue(prev, next, resolve_effective_build_queue_id(next))
}

pub fn build_matches_payload(
    build: &ChampionBuild,
    actual: &ChampSelectedPayload,
    build_queue_id: i32,
) -> bool {
    let build_has_position = !build.active_position.trim().is_empty();
    let position_mode_compatible = queue_uses_position(build_queue_id) || !build_has_position;

    build.champion_id == actual.champion_id
        && build.supports_runes == queue_supports_runes(build_queue_id)
        && build.supports_spells == queue_supports_spells(build_queue_id)
        && position_mode_compatible
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ReconciliationDecision {
    /// Champion differs from backend processed/applied or UI displayed state.
    Diverged {
        clear_previous_selections: bool,
        need_build_fetch: bool,
        skip_runes: bool,
        skip_spells: bool,
    },
    /// Same champion across backend and UI, but safety re-injection is required before match load.
    SafetyReinject {
        need_build_fetch: bool,
        skip_runes: bool,
        skip_spells: bool,
    },
    /// Already reconciled for this exact champion and applied state in the current FINALIZATION window.
    AlreadyReconciled,
}

/// Pure decision function comparing the real LCU champion against backend and UI state.
pub fn evaluate_reconciliation_decision(
    state: &ChampSelectSessionState,
    actual: &ChampSelectedPayload,
    prefs: &UserPreferences,
    build_queue_id: i32,
) -> ReconciliationDecision {
    let prev_scope_changed = state
        .last_payload
        .as_ref()
        .is_some_and(|prev| selection_scope_changed_for_queue(prev, actual, build_queue_id));
    let backend_champ_diverged = state.last_payload.is_none() || prev_scope_changed;
    let ui_champ_diverged = state
        .ui_displayed_champion_id
        .is_some_and(|displayed_id| displayed_id != actual.champion_id);

    let matching_build = (!prev_scope_changed)
        .then(|| {
            state
                .last_build
                .as_ref()
                .filter(|b| build_matches_payload(b, actual, build_queue_id))
        })
        .flatten();
    let has_matching_build = matching_build.is_some();

    let applied_matches = match (matching_build, &state.last_applied) {
        (Some(b), Some(a)) => a.matches_expected(actual.champion_id, build_queue_id, b, prefs),
        _ => false,
    };

    let (skip_runes, skip_spells) = match (matching_build, &state.last_applied) {
        (Some(b), Some(a))
            if a.champion_id == actual.champion_id && a.queue_id == build_queue_id =>
        {
            (
                a.supports_runes == b.supports_runes && a.runes_injected,
                a.supports_spells == b.supports_spells && a.spells_injected,
            )
        }
        _ => (false, false),
    };

    if backend_champ_diverged || ui_champ_diverged {
        return ReconciliationDecision::Diverged {
            clear_previous_selections: prev_scope_changed,
            need_build_fetch: !has_matching_build,
            skip_runes,
            skip_spells,
        };
    }

    let has_remaining_reinject_targets =
        (!skip_runes && prefs.auto_inject_runes && queue_supports_runes(build_queue_id))
            || (!skip_spells && prefs.auto_inject_spells && queue_supports_spells(build_queue_id))
            || prefs.auto_inject_items;

    if (state.reconciled_champion_id == Some(actual.champion_id) || !has_remaining_reinject_targets)
        && applied_matches
    {
        return ReconciliationDecision::AlreadyReconciled;
    }

    ReconciliationDecision::SafetyReinject {
        need_build_fetch: !has_matching_build,
        skip_runes,
        skip_spells,
    }
}

#[cfg(test)]
#[path = "reconcile_state_tests.rs"]
mod tests;

#[cfg(test)]
#[path = "reconcile_state_scope_tests.rs"]
mod scope_tests;
