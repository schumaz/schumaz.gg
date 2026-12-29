use std::sync::Arc;
use std::time::{Duration, Instant};
use tauri::Manager;

use crate::{build_provider, lcu_connector, logging, models, profile_provider, storage};

use super::BootstrapState;
use super::window_factory::AppLifecycleState;

/// Settle delay before running post-startup cache GC in the background,
/// avoiding disk I/O contention with initial UI rendering and asset hydration.
const POST_STARTUP_GC_SETTLE_DELAY: Duration = Duration::from_secs(7);

fn prewarm_disk_caches(
    disk_app: &tauri::AppHandle,
    disk_bootstrap: &BootstrapState,
    disk_paths: &storage::AppPaths,
    disk_settings: &storage::AppSettings,
    active_locale: models::AppLocale,
) -> Option<Arc<models::DataDragonCache>> {
    // Phase 1: hydrate DataDragon and localized skin names concurrently from disk.
    let ddragon_opt = std::thread::scope(|scope| {
        let skins_handle =
            scope.spawn(|| profile_provider::prewarm_skins_from_disk(active_locale));
        let ddragon_opt = build_provider::ddragon::prewarm_ddragon_from_disk(active_locale);
        let _ = skins_handle.join();
        ddragon_opt
    });
    disk_bootstrap.update(disk_app, "ddragon_disk", 40, false, false);

    // Phase 2: once DataDragon + skins are in RAM, hydrate profile and tier lists concurrently.
    if let Some(ref dd) = ddragon_opt {
        let ranked_dir = &disk_paths.opgg_ranked_dir;
        let arena_dir = &disk_paths.opgg_arena_dir;
        let aram_dir = &disk_paths.opgg_aram_dir;
        let ranked_region = &disk_settings.navigation.ranked_filter_region;
        let ranked_tier = &disk_settings.navigation.ranked_filter_tier;
        let ranked_patch = disk_settings.navigation.ranked_filter_patch.as_deref();
        let patch_48h_protection = disk_settings.automation.patch_48h_protection;

        std::thread::scope(|scope| {
            let profile_handle = scope.spawn(|| {
                profile_provider::prewarm_last_profile_from_disk(active_locale);
                disk_bootstrap.update(disk_app, "profile_disk", 60, false, false);
            });
            let ranked_handle = scope.spawn(|| {
                build_provider::analytics::ranked::prewarm_ranked_tier_list_from_dir(
                    ranked_dir,
                    ranked_region,
                    ranked_tier,
                    ranked_patch,
                    patch_48h_protection,
                    active_locale,
                    dd,
                );
            });
            let arena_handle = scope.spawn(|| {
                build_provider::analytics::arena::prewarm_arena_tier_list_from_dir(
                    arena_dir,
                    patch_48h_protection,
                    active_locale,
                    dd,
                );
            });
            build_provider::analytics::aram::prewarm_aram_tier_lists_from_dir(
                aram_dir,
                active_locale,
                dd,
            );
            let _ = profile_handle.join();
            let _ = ranked_handle.join();
            let _ = arena_handle.join();
        });
    } else {
        profile_provider::prewarm_last_profile_from_disk(active_locale);
        disk_bootstrap.update(disk_app, "profile_disk", 60, false, false);
    }

    disk_bootstrap.update(disk_app, "tier_lists_disk", 80, true, false);
    ddragon_opt
}

fn spawn_post_startup_gc(
    paths: storage::AppPaths,
    opgg_versions: Vec<String>,
    ddragon_version: Option<String>,
) {
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(POST_STARTUP_GC_SETTLE_DELAY).await;
        let started_at = Instant::now();
        let gc_stats = tokio::task::spawn_blocking(move || {
            storage::run_garbage_collector(
                &paths,
                &opgg_versions,
                ddragon_version.as_deref(),
                storage::now_unix_secs(),
            )
        })
        .await
        .unwrap_or_default();
        logging::log_info(
            "app.prewarm",
            format!(
                "event=post_startup_gc_done elapsed_ms={} gc_tmp={} gc_stale_patch={} gc_inactive={} gc_corrupt={} gc_over_quota={}",
                started_at.elapsed().as_millis(),
                gc_stats.removed_tmp_files,
                gc_stats.removed_stale_patch_files,
                gc_stats.removed_inactive_files,
                gc_stats.removed_corrupt_files,
                gc_stats.removed_over_quota_files,
            ),
        );
    });
}

fn spawn_prewarm_task(
    app_handle: tauri::AppHandle,
    bootstrap_state: BootstrapState,
    paths: storage::AppPaths,
    settings: storage::AppSettings,
    active_locale: models::AppLocale,
) {
    tauri::async_runtime::spawn(async move {
        let started_at = Instant::now();
        let disk_app = app_handle.clone();
        let disk_bootstrap = bootstrap_state.clone();
        let disk_paths = paths.clone();
        let disk_settings = settings;
        let ddragon_opt = tokio::task::spawn_blocking(move || {
            prewarm_disk_caches(
                &disk_app,
                &disk_bootstrap,
                &disk_paths,
                &disk_settings,
                active_locale,
            )
        })
        .await
        .ok()
        .flatten();
        let disk_elapsed_ms = started_at.elapsed().as_millis();

        let client = build_provider::shared_http_client();
        let (ddragon_refresh_res, opgg_versions) = tokio::join!(
            build_provider::refresh_ddragon_if_outdated(client, active_locale),
            build_provider::fetch_opgg_versions(client, "global"),
        );

        bootstrap_state.update(&app_handle, "ready", 100, true, true);

        let ddragon_ver = ddragon_refresh_res
            .as_ref()
            .map(|d| d.version.as_str())
            .or_else(|_| ddragon_opt.as_ref().map(|d| d.version.as_str()).ok_or(()))
            .unwrap_or("none");
        let active_patch = opgg_versions.first().map(String::as_str).unwrap_or("none");
        logging::log_info(
            "app.prewarm",
            format!(
                "event=prewarm_done elapsed_ms={} disk_ms={} ddragon={} patch={} gc=deferred",
                started_at.elapsed().as_millis(),
                disk_elapsed_ms,
                ddragon_ver,
                active_patch,
            ),
        );

        let gc_ddragon_version = ddragon_refresh_res
            .as_ref()
            .ok()
            .map(|d| d.version.clone());
        spawn_post_startup_gc(paths, opgg_versions, gc_ddragon_version);
    });
}

/// Ensures the full disk/network prewarm task runs once (on normal startup or first lazy window open).
pub fn ensure_full_prewarm_started(app_handle: &tauri::AppHandle) {
    let Some(lifecycle) = app_handle.try_state::<AppLifecycleState>() else {
        return;
    };
    if !lifecycle.claim_full_prewarm() {
        return;
    }

    let Some(paths) = storage::global_paths().cloned() else {
        return;
    };
    let Some(bootstrap_state) = app_handle.try_state::<BootstrapState>() else {
        return;
    };
    let settings = storage::get_global_settings();
    let active_locale = settings.general.language.unwrap_or_default();

    spawn_prewarm_task(
        app_handle.clone(),
        bootstrap_state.inner().clone(),
        paths,
        settings,
        active_locale,
    );
}

/// While headless after `--autostart`, waits passively for LCU connection and prewarms only DataDragon
/// from disk so Champ Select injection is instant without loading tier lists or WebView2.
pub fn spawn_headless_lcu_ddragon_prewarm(app_handle: tauri::AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut rx = lcu_connector::subscribe_lcu_connection();
        loop {
            if *rx.borrow() {
                if let Some(lifecycle) = app_handle.try_state::<AppLifecycleState>()
                    && !lifecycle.is_full_prewarm_started()
                    && lifecycle.claim_ddragon_prewarm()
                {
                    let locale = storage::get_global_settings()
                        .general
                        .language
                        .unwrap_or_default();
                    let started_at = Instant::now();
                    let warmed = tokio::task::spawn_blocking(move || {
                        build_provider::ddragon::prewarm_ddragon_from_disk(locale)
                            .map(|d| d.version.clone())
                    })
                    .await
                    .ok()
                    .flatten();
                    logging::log_info(
                        "app.prewarm",
                        format!(
                            "event=headless_ddragon_prewarm elapsed_ms={} ddragon={}",
                            started_at.elapsed().as_millis(),
                            warmed.as_deref().unwrap_or("miss"),
                        ),
                    );
                }
                break;
            }
            if rx.changed().await.is_err() {
                break;
            }
        }
    });
}
