pub mod app_bootstrap;
pub mod commands;
pub mod lcu_connector;
pub mod lcu_injector;
pub mod models;
pub mod profile_provider;
pub mod updater;
pub mod ws_listener;

pub use schumaz_domain::{
    IdleMemoryTrimStats, build_provider, logging, storage, trim_idle_memory_caches,
    trim_idle_memory_caches_for,
};

pub use app_bootstrap::{
    WindowGraphicsTier, focus_main_window, is_window_minimized_or_hidden,
    request_taskbar_attention, resolve_window_graphics_tier,
};

use tauri_specta::{Builder, collect_commands, collect_events};

pub fn specta_builder() -> Builder<tauri::Wry> {
    Builder::<tauri::Wry>::new()
        .commands(collect_commands![
            commands::get_recommended_build_for_champion,
            commands::update_build_filters,
            commands::prewarm_cached_build_from_disk,
            commands::get_summoner_status,
            commands::get_gameflow_phase,
            commands::get_active_champ_select_snapshot,
            commands::get_cached_player_profile,
            commands::get_cached_profile_meta_summary,
            commands::get_player_profile,
            commands::get_player_match_history_page,
            commands::get_match_scoreboard_detail,
            commands::sync_displayed_champion,
            commands::select_lobby_preselect_slot,
            commands::sync_user_preferences,
            commands::set_locale,
            commands::inject_summoner_spells,
            commands::inject_rune_page,
            commands::inject_item_build,
            commands::get_aram_tier_list,
            commands::get_aram_mayhem_augments,
            commands::get_aram_champion_build,
            commands::get_ranked_tier_list,
            commands::get_ranked_champion_build,
            commands::get_arena_tier_list,
            commands::get_arena_champion_build,
            commands::get_bootstrap_status,
            commands::get_app_distribution_info,
            commands::probe_for_app_update,
            commands::record_update_check_completed,
            commands::get_hardware_acceleration_status,
            commands::set_hardware_acceleration,
            commands::set_close_to_tray,
            commands::get_autostart_status,
            commands::set_autostart_enabled,
            commands::get_app_settings,
            commands::update_profile_appearance,
            commands::update_navigation_state,
            commands::set_favorite_champions,
            commands::complete_language_onboarding,
            commands::complete_flash_onboarding,
            commands::get_local_cache_info,
            commands::clear_local_cache,
            commands::get_diagnostic_summary,
            commands::open_logs_folder,
            commands::restart_app
        ])
        .events(collect_events![
            models::BootstrapProgress,
            models::LcuConnected,
            models::LcuDisconnected,
            models::ChampSelected,
            models::ChampSelectEnded,
            models::RecommendedBuild,
            models::BuildInjected,
            models::ChampSelectReconciled,
            models::ProfileRefreshRequested,
            models::GameflowPhaseChanged,
            models::MatchEnded,
            models::WindowMinimizedChanged,
            models::CacheCleared
        ])
        .dangerously_cast_bigints_to_number()
}

pub fn export_bindings() {
    schumaz_models::export_bindings();
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Intentional: keep lean `ring` TLS stack without reintroducing `aws-lc-rs`.
    #[allow(deprecated)]
    let _ = rustls::crypto::ring::default_provider().install_default();
    let builder = specta_builder();

    #[cfg(debug_assertions)]
    builder
        .export(
            specta_typescript::Typescript::default(),
            "../src/types/bindings.ts",
        )
        .expect("Failed to export TypeScript bindings");

    let runtime_state = app_bootstrap::WindowRuntimeState::default();

    let tauri_builder = tauri::Builder::default();
    #[cfg(desktop)]
    let tauri_builder = tauri_builder
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            app_bootstrap::focus_main_window(app);
        }))
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec![app_bootstrap::AUTOSTART_LAUNCH_ARG]),
        ));

    let app = tauri_builder
        .plugin(tauri_plugin_opener::init())
        .register_asynchronous_uri_scheme_protocol("schumaz-asset", |_ctx, request, responder| {
            let uri_path = request.uri().path().to_string();
            app_bootstrap::handle_schumaz_asset_protocol(uri_path, responder);
        })
        .on_window_event({
            let window_state = runtime_state.clone();
            move |window, event| {
                app_bootstrap::handle_window_event(window, event, &window_state);
            }
        })
        .invoke_handler(builder.invoke_handler())
        .setup({
            let window_state = runtime_state.clone();
            move |app| {
                #[cfg(desktop)]
                app.handle()
                    .plugin(tauri_plugin_updater::Builder::new().build())?;

                builder.mount_events(app)?;
                app_bootstrap::setup_app(app, &window_state)
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(|app_handle, event| match event {
        tauri::RunEvent::ExitRequested { api, code, .. }
            if code.is_none() && !app_bootstrap::should_allow_exit(app_handle) =>
        {
            api.prevent_exit();
        }
        tauri::RunEvent::Exit => {
            logging::log_info("app.lifecycle", "event=exit");
            logging::shutdown_logging();
        }
        _ => {}
    });
}

#[cfg(test)]
mod ipc_parity_tests {
    use specta_typescript::Typescript;

    #[test]
    fn test_models_ipc_export_matches_tauri_specta_builder_exactly() {
        let tmp_dir = std::env::temp_dir();
        let tmp_path = tmp_dir.join(format!(
            "schumaz_specta_parity_{}_{}.ts",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        super::specta_builder()
            .export(Typescript::default(), &tmp_path)
            .expect("tauri-specta export should succeed");
        let tauri_ts = std::fs::read_to_string(&tmp_path)
            .expect("temp tauri-specta bindings should be readable");
        let _ = std::fs::remove_file(&tmp_path);

        let models_ts = schumaz_models::export_ts_string()
            .expect("schumaz-models export should succeed");
        assert_eq!(models_ts, tauri_ts);
    }
}
