use super::live_injection::{inject_item_sets, inject_specific_rune_page};
use super::live_lobby::{
    inject_multi_item_sets, patch_single_lobby_slot_runes, patch_single_lobby_slot_spells,
};
use super::{
    build_spells_payload, get_user_preferences, normalize_item_build_queue_id,
    set_selected_build, set_selected_rune_page, set_selected_spell_pair,
};
use crate::models::{
    AppLocale, UserPreferences, is_arena_queue, queue_supports_runes, queue_supports_spells,
};
use crate::storage::AppSettings;
use crate::ws_listener::{
    ChampSelectSessionState, lobby_actions::resolve_lobby_target_slot,
    resolve_effective_build_position, resolve_effective_build_queue_id, shared_coordinator,
    shared_session_state,
};
use crate::{build_provider, lcu_connector, logging, storage};

fn queue_ids_compatible(session_queue_id: i32, resolved_queue_id: i32) -> bool {
    session_queue_id == resolved_queue_id
        || (is_arena_queue(session_queue_id) && is_arena_queue(resolved_queue_id))
}

fn build_matches_manual_item_target(
    build: &build_provider::ChampionBuild,
    champion_id: i32,
    resolved_queue_id: i32,
) -> bool {
    build.champion_id == champion_id
        && build.supports_runes == queue_supports_runes(resolved_queue_id)
        && build.supports_spells == queue_supports_spells(resolved_queue_id)
}

/// Resolves an active session build (preserving active lane/filters) and fallback position
/// from `ChampSelectSessionState` for a manual item build selection.
pub(crate) fn resolve_session_build_for_manual_item_injection(
    state: &ChampSelectSessionState,
    champion_id: i32,
    resolved_queue_id: i32,
) -> (Option<build_provider::ChampionBuild>, Option<String>) {
    let Some(payload) = state.last_payload.as_ref() else {
        return (None, None);
    };

    let session_queue_id = resolve_effective_build_queue_id(payload);
    if !queue_ids_compatible(session_queue_id, resolved_queue_id) {
        return (None, None);
    }

    if payload.is_lobby_preselect {
        let target_slot = resolve_lobby_target_slot(payload, champion_id);
        let cached_build = target_slot
            .and_then(|slot_idx| state.lobby_builds.get(&slot_idx))
            .filter(|b| build_matches_manual_item_target(b, champion_id, resolved_queue_id))
            .or_else(|| {
                state
                    .lobby_builds
                    .values()
                    .find(|b| build_matches_manual_item_target(b, champion_id, resolved_queue_id))
            })
            .or_else(|| {
                state
                    .last_build
                    .as_ref()
                    .filter(|b| build_matches_manual_item_target(b, champion_id, resolved_queue_id))
            })
            .cloned();
        let fallback_pos = target_slot.and_then(|slot_idx| {
            payload
                .lobby_slots
                .iter()
                .find(|slot| slot.slot_index == slot_idx)
                .and_then(|slot| slot.assigned_position.clone())
        });
        return (cached_build, fallback_pos);
    }

    let cached_build = state
        .last_build
        .as_ref()
        .filter(|b| build_matches_manual_item_target(b, champion_id, resolved_queue_id))
        .cloned();
    let fallback_pos = (payload.champion_id == champion_id)
        .then(|| resolve_effective_build_position(payload, resolved_queue_id))
        .flatten();
    (cached_build, fallback_pos)
}

/// Connects to LCU, saves the selected rune page index, and injects it immediately.
pub async fn apply_manual_rune_page(
    champion_id: i32,
    champion_name: &str,
    page_index: usize,
    primary_style_id: i32,
    sub_style_id: i32,
    selected_perk_ids: &[i32],
) -> Result<(), String> {
    set_selected_rune_page(champion_id, page_index);
    let conn = lcu_connector::LcuConnection::connect_async()
        .await
        .map_err(|e| format!("Não foi possível conectar ao cliente do LoL: {}", e))?;

    let coordinator = shared_coordinator();
    let _inject_guard = coordinator.lock_injection().await;

    inject_specific_rune_page(
        &conn,
        champion_id,
        champion_name,
        page_index,
        primary_style_id,
        sub_style_id,
        selected_perk_ids,
    )
    .await?;

    if let Some((slot_idx, active_champ_id, is_editable)) =
        crate::ws_listener::active_lobby_preselect_context().await
        && is_editable
    {
        let target_slot = (active_champ_id == champion_id).then_some(slot_idx);
        if let Err(err) = patch_single_lobby_slot_runes(
            &conn,
            target_slot,
            champion_id,
            primary_style_id,
            sub_style_id,
            selected_perk_ids,
        )
        .await
        {
            logging::log_warn(
                "lcu.injector",
                format!("event=lobby_slot_rune_patch_failed champ_id={champion_id} err={err}"),
            );
        }
    }

    Ok(())
}

/// Saves optional spell pair selection, connects to LCU, and patches summoner spells.
pub async fn apply_manual_summoner_spells(
    spell1_id: i32,
    spell2_id: i32,
    champion_id: Option<i32>,
) -> Result<(), String> {
    let initial_lobby_ctx = crate::ws_listener::active_lobby_preselect_context().await;
    let target_champ_for_selection =
        champion_id.or_else(|| initial_lobby_ctx.map(|(_, cid, _)| cid));
    if let Some(champ_id) = target_champ_for_selection {
        set_selected_spell_pair(champ_id, spell1_id, spell2_id);
    }
    let conn = lcu_connector::LcuConnection::connect_async()
        .await
        .map_err(|e| format!("Não foi possível conectar ao cliente do LoL: {}", e))?;

    let coordinator = shared_coordinator();
    let _inject_guard = coordinator.lock_injection().await;

    let lobby_ctx = crate::ws_listener::active_lobby_preselect_context().await;
    if let Some((slot_idx, active_champ_id, is_editable)) = lobby_ctx {
        if !is_editable {
            return Err(
                "Os feitiços do lobby não podem ser alterados durante a fila ou partida."
                    .to_string(),
            );
        }
        let target_champ = champion_id.unwrap_or(active_champ_id);
        if champion_id.is_none() && target_champ_for_selection != Some(target_champ) {
            set_selected_spell_pair(target_champ, spell1_id, spell2_id);
        }
        let target_slot = (target_champ == active_champ_id).then_some(slot_idx);
        patch_single_lobby_slot_spells(&conn, target_slot, target_champ, spell1_id, spell2_id)
            .await?;
        return Ok(());
    }

    let payload = build_spells_payload(spell1_id, spell2_id)?;
    conn.patch_summoner_spells(&payload)
        .await
        .map_err(|e| format!("Falha ao injetar feitiços no Champ Select: {}", e))?;
    Ok(())
}

/// Records item build selection, reuses the active filtered session build when available,
/// and injects item sets serialized through the shared Champ Select injection lock.
pub async fn apply_manual_item_build(
    champion_id: i32,
    queue_id: Option<i32>,
    build_index: Option<usize>,
) -> Result<(), String> {
    if let Some(idx) = build_index {
        set_selected_build(champion_id, idx);
    }

    let conn = lcu_connector::LcuConnection::connect_async()
        .await
        .map_err(|e| format!("Não foi possível conectar ao cliente do LoL: {}", e))?;
    let summoner_id = conn
        .resolve_current_summoner_id()
        .await
        .map_err(|e| format!("Falha ao obter invocador: {}", e))?;

    let lcu_queue_id = if queue_id.is_none() {
        conn.get_current_queue_id().await.ok()
    } else {
        None
    };

    let coordinator = shared_coordinator();
    let mut inject_guard = coordinator.lock_injection().await;

    let (resolved_queue_id, cached_build, fallback_position) = {
        let state_ref = shared_session_state();
        let guard = state_ref.lock().await;
        let session_queue_id = guard.last_payload.as_ref().map(|p| p.queue_id);
        let resolved_q = normalize_item_build_queue_id(queue_id, lcu_queue_id.or(session_queue_id));
        let (cached, fallback_pos) =
            resolve_session_build_for_manual_item_injection(&guard, champion_id, resolved_q);
        (resolved_q, cached, fallback_pos)
    };

    let build = if let Some(build) = cached_build {
        build
    } else {
        drop(inject_guard);
        let client = build_provider::shared_http_client();
        let fetched = build_provider::get_recommended_build_with_filters(
            client,
            champion_id,
            resolved_queue_id,
            fallback_position.as_deref(),
            None,
            None,
            None,
        )
        .await?;
        inject_guard = coordinator.lock_injection().await;
        let state_ref = shared_session_state();
        let guard = state_ref.lock().await;
        let (latest_cached, _) =
            resolve_session_build_for_manual_item_injection(&guard, champion_id, resolved_queue_id);
        latest_cached.unwrap_or(fetched)
    };

    let result = if let Some(other_builds) =
        crate::ws_listener::get_cached_lobby_builds_for_merge().await
    {
        let mut pending = Some(build);
        let mut merged = Vec::with_capacity(other_builds.len() + 1);
        for existing in other_builds {
            if existing.champion_id == champion_id {
                if let Some(updated) = pending.take() {
                    merged.push(updated);
                }
            } else {
                merged.push(existing);
            }
        }
        if let Some(updated) = pending {
            merged.push(updated);
        }
        let refs: Vec<&build_provider::ChampionBuild> = merged.iter().collect();
        inject_multi_item_sets(&conn, summoner_id, &refs).await
    } else {
        inject_item_sets(&conn, summoner_id, &build).await
    };
    drop(inject_guard);
    result
}

/// Syncs user preferences to the unified `SettingsStore` + `UserSettings.ini`, warms DataDragon on locale change,
/// and runs daily mission auto-mark if enabled.
pub fn sync_user_preferences_service(preferences: UserPreferences) {
    let prev = get_user_preferences();
    let should_auto_mark = preferences.auto_mark_daily_missions_read;
    let target_locale = preferences.language;
    let _ = storage::update_global_settings(|s| {
        if s.general.language.is_some() {
            s.general.language = Some(target_locale);
        }
        s.automation = preferences;
    });

    if prev.language != target_locale {
        let client = build_provider::shared_http_client().clone();
        tauri::async_runtime::spawn(async move {
            let _ =
                build_provider::get_or_init_ddragon_cache_for_locale(&client, target_locale).await;
        });
    }
    if should_auto_mark {
        if !prev.auto_mark_daily_missions_read {
            lcu_connector::reset_auto_mark_session_state();
            lcu_connector::reset_auto_mark_sweep_session();
        }
        lcu_connector::spawn_auto_mark_daily_missions_if_enabled();
    }
}

/// Updates the active backend locale, persists it to `UserSettings.ini`, and pre-warms DataDragon.
pub fn set_locale_service(locale: AppLocale) {
    let _ = storage::update_global_settings(|s| {
        s.general.language = Some(locale);
        s.automation.language = locale;
    });
    let client = build_provider::shared_http_client().clone();
    tauri::async_runtime::spawn(async move {
        let _ = build_provider::get_or_init_ddragon_cache_for_locale(&client, locale).await;
    });
}

/// Marks language onboarding completed, persists locale to `UserSettings.ini`, and pre-warms DataDragon.
pub fn complete_language_onboarding_service(locale: AppLocale) -> Result<AppSettings, String> {
    let updated = storage::update_global_settings(|s| {
        s.general.language = Some(locale);
        s.general.language_onboarding_completed = true;
        s.automation.language = locale;
    })?;

    let client = build_provider::shared_http_client().clone();
    tauri::async_runtime::spawn(async move {
        let _ = build_provider::get_or_init_ddragon_cache_for_locale(&client, locale).await;
    });

    Ok(updated)
}

#[cfg(test)]
#[path = "service_tests.rs"]
mod tests;
