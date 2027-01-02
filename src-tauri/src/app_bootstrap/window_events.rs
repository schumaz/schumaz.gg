mod persistence;

use std::sync::{
    Arc, Mutex,
    atomic::{AtomicBool, AtomicU64, Ordering},
};

use tauri::Manager;
use tauri_specta::Event;

use crate::{models, storage};

use super::webview_power::{
    UNSET_POWER_POLICY_SLOT, apply_webview_power_policy_if_changed, evaluate_webview_power_policy,
    is_window_minimized_or_hidden,
};
use persistence::{
    capture_window_settings, pack_min_size_slot, schedule_debounced_window_save,
    sync_window_min_size_for_current_monitor,
};

#[cfg(test)]
use persistence::{apply_captured_window_metrics, resolve_min_size_update};

const WIN32_MINIMIZED_COORD_THRESHOLD: i32 = -30_000;
const UNSET_MIN_SIZE_SLOT: u64 = 0;
pub const WINDOW_BOUNDS_SAVE_DEBOUNCE_MS: u64 = 450;

#[derive(Clone)]
pub struct WindowRuntimeState {
    pub was_minimized: Arc<AtomicBool>,
    pub restoring_window: Arc<AtomicBool>,
    pub window_tracker: Arc<Mutex<storage::WindowSettings>>,
    pub window_save_seq: Arc<AtomicU64>,
    pub window_save_worker_active: Arc<AtomicBool>,
    pub last_power_policy: Arc<AtomicU64>,
    pub last_min_size: Arc<AtomicU64>,
}

impl WindowRuntimeState {
    pub fn set_last_min_size(&self, min_width: f64, min_height: f64) {
        self.last_min_size
            .store(pack_min_size_slot(min_width, min_height), Ordering::SeqCst);
    }
}

impl Default for WindowRuntimeState {
    fn default() -> Self {
        Self {
            was_minimized: Arc::new(AtomicBool::new(false)),
            restoring_window: Arc::new(AtomicBool::new(false)),
            window_tracker: Arc::new(Mutex::new(storage::WindowSettings::default())),
            window_save_seq: Arc::new(AtomicU64::new(0)),
            window_save_worker_active: Arc::new(AtomicBool::new(false)),
            last_power_policy: Arc::new(AtomicU64::new(UNSET_POWER_POLICY_SLOT)),
            last_min_size: Arc::new(AtomicU64::new(UNSET_MIN_SIZE_SLOT)),
        }
    }
}

/// Returns true when closing the main window should terminate the application process.
pub fn should_allow_exit_on_window_close(close_to_tray: bool) -> bool {
    !close_to_tray
}

/// Flashes the Windows taskbar icon continuously until the user clicks/focuses the window.
pub fn request_taskbar_attention(app_handle: &tauri::AppHandle) {
    if let Some(window) = app_handle.get_webview_window("main") {
        let _ = window.request_user_attention(Some(tauri::UserAttentionType::Critical));
    }
}

/// Shows/focuses (or lazily recreates) the `"main"` window on second-instance launch or tray open.
pub fn focus_main_window(app_handle: &tauri::AppHandle) {
    let _ = super::window_factory::show_or_create_main_window(app_handle);
}

/// Returns true when `event` can affect minimized/visibility/power-policy state, avoiding Win32
/// queries on every frame of normal window dragging or resizing.
pub fn should_sync_minimized_state_for_event(
    event: &tauri::WindowEvent,
    was_minimized: bool,
) -> bool {
    match event {
        tauri::WindowEvent::Focused(_) => true,
        tauri::WindowEvent::Resized(size) => was_minimized || size.width == 0 || size.height == 0,
        tauri::WindowEvent::Moved(pos) => {
            was_minimized
                || pos.x <= WIN32_MINIMIZED_COORD_THRESHOLD
                || pos.y <= WIN32_MINIMIZED_COORD_THRESHOLD
        }
        _ => false,
    }
}

/// Returns true when `event` carries Win32 minimized sentinel geometry (`0×0` or `<= -30000`).
pub fn is_minimized_geometry_event(event: &tauri::WindowEvent) -> bool {
    match event {
        tauri::WindowEvent::Resized(size) => size.width == 0 || size.height == 0,
        tauri::WindowEvent::Moved(pos) => {
            pos.x <= WIN32_MINIMIZED_COORD_THRESHOLD || pos.y <= WIN32_MINIMIZED_COORD_THRESHOLD
        }
        _ => false,
    }
}

/// Handles window focus, pause-animation tracking, dynamic Win32 min-size sync, debounced bounds
/// persistence, and close-to-tray lifecycle.
pub fn handle_window_event(
    window: &tauri::Window,
    event: &tauri::WindowEvent,
    state: &WindowRuntimeState,
) {
    if matches!(event, tauri::WindowEvent::Focused(true)) {
        let _ = window.request_user_attention(None);
    }

    if window.label() != "main" {
        return;
    }

    if should_sync_minimized_state_for_event(event, state.was_minimized.load(Ordering::SeqCst)) {
        let is_minimized = window.is_minimized().unwrap_or(false);
        let is_visible = window.is_visible().unwrap_or(true);
        let is_focused = !matches!(event, tauri::WindowEvent::Focused(false));
        let minimized = is_window_minimized_or_hidden(is_minimized, is_visible);
        let prev = state.was_minimized.swap(minimized, Ordering::SeqCst);
        if prev != minimized {
            let _ = models::WindowMinimizedChanged(minimized).emit(window.app_handle());
        }
        if let Some(webview_win) = window.app_handle().get_webview_window("main") {
            let policy = evaluate_webview_power_policy(
                is_minimized,
                is_visible,
                is_focused,
                crate::ws_listener::is_in_game_phase_active(),
            );
            apply_webview_power_policy_if_changed(&webview_win, &state.last_power_policy, policy);
        }
    }

    match event {
        tauri::WindowEvent::ScaleFactorChanged { scale_factor, .. } => {
            if state.restoring_window.load(Ordering::Relaxed) {
                return;
            }
            sync_window_min_size_for_current_monitor(
                window,
                &state.last_min_size,
                Some(*scale_factor),
            );
            schedule_debounced_window_save(window.app_handle(), state);
        }
        tauri::WindowEvent::Moved(_) => {
            if state.restoring_window.load(Ordering::Relaxed) || is_minimized_geometry_event(event)
            {
                return;
            }
            sync_window_min_size_for_current_monitor(window, &state.last_min_size, None);
            schedule_debounced_window_save(window.app_handle(), state);
        }
        tauri::WindowEvent::Resized(_) => {
            if state.restoring_window.load(Ordering::Relaxed) || is_minimized_geometry_event(event)
            {
                return;
            }
            schedule_debounced_window_save(window.app_handle(), state);
        }
        tauri::WindowEvent::CloseRequested { .. } => {
            state.window_save_seq.fetch_add(1, Ordering::SeqCst);
            let snapshot = capture_window_settings(window, &state.window_tracker)
                .or_else(|| state.window_tracker.lock().ok().map(|g| g.clone()));
            let close_to_tray = storage::get_global_settings().general.close_to_tray;
            if should_allow_exit_on_window_close(close_to_tray) {
                if let Some(snapshot) = snapshot {
                    let _ = storage::update_window_settings_if_changed(snapshot);
                }
                super::window_factory::allow_app_exit(window.app_handle());
            } else {
                if let Some(snapshot) = snapshot {
                    tauri::async_runtime::spawn_blocking(move || {
                        let _ = storage::update_window_settings_if_changed(snapshot);
                    });
                }
                crate::trim_idle_memory_caches_for("close_to_tray");
            }
        }
        _ => {}
    }
}

#[cfg(test)]
#[path = "window_events_tests.rs"]
mod tests;
