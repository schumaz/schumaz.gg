use std::sync::{
    Arc, Mutex,
    atomic::{AtomicU64, Ordering},
};
use std::time::Duration;

use tauri::Manager;

use crate::storage;

use super::{WIN32_MINIMIZED_COORD_THRESHOLD, WINDOW_BOUNDS_SAVE_DEBOUNCE_MS, WindowRuntimeState};

pub(super) fn apply_captured_window_metrics(
    target: &mut storage::WindowSettings,
    is_maximized: bool,
    monitor_name: Option<String>,
    scale_factor: f64,
    inner_size: Option<(u32, u32)>,
    outer_pos: Option<(i32, i32)>,
) -> bool {
    if let Some((w, h)) = inner_size
        && (w == 0 || h == 0)
    {
        return false;
    }

    if !is_maximized
        && let Some((x, y)) = outer_pos
        && (x <= WIN32_MINIMIZED_COORD_THRESHOLD || y <= WIN32_MINIMIZED_COORD_THRESHOLD)
    {
        return false;
    }

    target.window_maximized = is_maximized;
    if let Some(name) = monitor_name
        .as_deref()
        .map(str::trim)
        .filter(|n| !n.is_empty())
    {
        target.window_monitor = Some(name.to_string());
    }

    // Only update logical size & physical position when not maximized so restoring un-maximizes to the normal rect.
    if !is_maximized {
        let scale = if scale_factor.is_finite() && scale_factor > 0.0 {
            scale_factor
        } else {
            1.0
        };
        if let Some((w, h)) = inner_size {
            let logical_w = f64::from(w) / scale;
            let logical_h = f64::from(h) / scale;
            if logical_w >= storage::MIN_SANITY_WINDOW_WIDTH
                && logical_h >= storage::MIN_SANITY_WINDOW_HEIGHT
            {
                target.window_width = logical_w;
                target.window_height = logical_h;
            }
        }
        if let Some((x, y)) = outer_pos {
            target.window_x = Some(f64::from(x));
            target.window_y = Some(f64::from(y));
        }
    }

    true
}

fn record_window_metrics(
    tracker: &Arc<Mutex<storage::WindowSettings>>,
    is_maximized: bool,
    monitor_name: Option<String>,
    scale: f64,
    inner_size: Option<(u32, u32)>,
    outer_pos: Option<(i32, i32)>,
) -> Option<storage::WindowSettings> {
    let mut guard = tracker.lock().ok()?;
    if !apply_captured_window_metrics(
        &mut guard,
        is_maximized,
        monitor_name,
        scale,
        inner_size,
        outer_pos,
    ) {
        return None;
    }

    Some(guard.clone())
}

macro_rules! capture_metrics_for_window {
    ($window:expr, $tracker:expr) => {{
        if $window.is_minimized().unwrap_or(false) || !$window.is_visible().unwrap_or(true) {
            None
        } else {
            let is_maximized = $window.is_maximized().unwrap_or(false);
            let current_monitor = $window.current_monitor().ok().flatten();
            let monitor_name = current_monitor.as_ref().and_then(|m| m.name().cloned());
            let scale = current_monitor
                .as_ref()
                .map(|m| m.scale_factor())
                .or_else(|| $window.scale_factor().ok())
                .unwrap_or(1.0);
            let inner_size = $window.inner_size().ok().map(|s| (s.width, s.height));
            let outer_pos = $window.outer_position().ok().map(|p| (p.x, p.y));
            record_window_metrics(
                $tracker,
                is_maximized,
                monitor_name,
                scale,
                inner_size,
                outer_pos,
            )
        }
    }};
}

pub(super) fn capture_window_settings(
    window: &tauri::Window,
    tracker: &Arc<Mutex<storage::WindowSettings>>,
) -> Option<storage::WindowSettings> {
    capture_metrics_for_window!(window, tracker)
}

fn capture_webview_window_settings(
    window: &tauri::WebviewWindow,
    tracker: &Arc<Mutex<storage::WindowSettings>>,
) -> Option<storage::WindowSettings> {
    capture_metrics_for_window!(window, tracker)
}

async fn capture_main_window_settings_on_main_thread(
    app_handle: &tauri::AppHandle,
    tracker: &Arc<Mutex<storage::WindowSettings>>,
) -> Option<storage::WindowSettings> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    let handle_for_main = app_handle.clone();
    let tracker_for_main = Arc::clone(tracker);
    if app_handle
        .run_on_main_thread(move || {
            let snapshot = handle_for_main
                .get_webview_window("main")
                .and_then(|win| capture_webview_window_settings(&win, &tracker_for_main));
            let _ = tx.send(snapshot);
        })
        .is_err()
    {
        return None;
    }
    rx.await.ok().flatten()
}

async fn run_debounced_window_save_loop(app_handle: tauri::AppHandle, state: WindowRuntimeState) {
    loop {
        let observed_seq = state.window_save_seq.load(Ordering::SeqCst);
        tokio::time::sleep(Duration::from_millis(WINDOW_BOUNDS_SAVE_DEBOUNCE_MS)).await;

        if state.window_save_seq.load(Ordering::SeqCst) != observed_seq {
            continue;
        }

        if !state.restoring_window.load(Ordering::SeqCst)
            && let Some(snapshot) =
                capture_main_window_settings_on_main_thread(&app_handle, &state.window_tracker)
                    .await
            && !state.restoring_window.load(Ordering::SeqCst)
            && state.window_save_seq.load(Ordering::SeqCst) == observed_seq
        {
            let _ = tokio::task::spawn_blocking(move || {
                storage::update_window_settings_if_changed(snapshot)
            })
            .await;
        }

        state
            .window_save_worker_active
            .store(false, Ordering::SeqCst);
        if state.window_save_seq.load(Ordering::SeqCst) != observed_seq
            && state
                .window_save_worker_active
                .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
                .is_ok()
        {
            continue;
        }
        break;
    }
}

pub(super) fn schedule_debounced_window_save(
    app_handle: &tauri::AppHandle,
    state: &WindowRuntimeState,
) {
    state.window_save_seq.fetch_add(1, Ordering::SeqCst);
    if state
        .window_save_worker_active
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_ok()
    {
        let app_handle = app_handle.clone();
        let state = state.clone();
        tauri::async_runtime::spawn(async move {
            run_debounced_window_save_loop(app_handle, state).await;
        });
    }
}

pub(crate) fn pack_min_size_slot(min_width: f64, min_height: f64) -> u64 {
    let w = min_width.round().clamp(1.0, f64::from(u32::MAX)) as u32;
    let h = min_height.round().clamp(1.0, f64::from(u32::MAX)) as u32;
    (u64::from(w) << 32) | u64::from(h)
}

/// Computes the effective logical minimum size for a monitor's physical work-area and returns
/// `Some((w, h))` only when it differs from `last_slot` (avoiding redundant Win32 calls).
pub(super) fn resolve_min_size_update(
    last_slot: &AtomicU64,
    work_width_phys: u32,
    work_height_phys: u32,
    scale_factor: f64,
) -> Option<(f64, f64)> {
    if work_width_phys == 0 || work_height_phys == 0 {
        return None;
    }
    let (min_w, min_h) = storage::effective_min_logical_size(
        f64::from(work_width_phys),
        f64::from(work_height_phys),
        scale_factor,
    );
    let next_slot = pack_min_size_slot(min_w, min_h);
    if last_slot.load(Ordering::Relaxed) == next_slot {
        return None;
    }
    Some((min_w, min_h))
}

pub(super) fn sync_window_min_size_for_current_monitor(
    window: &tauri::Window,
    last_min_size: &AtomicU64,
    scale_override: Option<f64>,
) {
    let Ok(Some(monitor)) = window.current_monitor() else {
        return;
    };
    let work = monitor.work_area();
    let scale = scale_override
        .filter(|s| s.is_finite() && *s > 0.0)
        .unwrap_or_else(|| monitor.scale_factor());
    if let Some((min_w, min_h)) =
        resolve_min_size_update(last_min_size, work.size.width, work.size.height, scale)
        && window
            .set_min_size(Some(tauri::Size::Logical(tauri::LogicalSize::new(
                min_w, min_h,
            ))))
            .is_ok()
    {
        last_min_size.store(pack_min_size_slot(min_w, min_h), Ordering::SeqCst);
    }
}
