use super::*;

#[test]
fn test_is_window_minimized_or_hidden_preserves_unfocused_visible_window() {
    assert!(!is_window_minimized_or_hidden(false, true));
    assert!(is_window_minimized_or_hidden(true, true));
    assert!(is_window_minimized_or_hidden(false, false));
    assert!(is_window_minimized_or_hidden(true, false));
}

#[test]
fn test_should_allow_exit_on_window_close_respects_close_to_tray() {
    assert!(should_allow_exit_on_window_close(false));
    assert!(!should_allow_exit_on_window_close(true));
}

#[test]
fn test_should_sync_minimized_state_for_event_skips_normal_drag_and_resize() {
    let normal_move = tauri::WindowEvent::Moved(tauri::PhysicalPosition::new(160, 120));
    let normal_resize = tauri::WindowEvent::Resized(tauri::PhysicalSize::new(1280, 720));
    let sentinel_move = tauri::WindowEvent::Moved(tauri::PhysicalPosition::new(-32000, -32000));
    let zero_resize = tauri::WindowEvent::Resized(tauri::PhysicalSize::new(0, 0));

    assert!(!should_sync_minimized_state_for_event(&normal_move, false));
    assert!(!should_sync_minimized_state_for_event(
        &normal_resize,
        false
    ));
    assert!(!should_sync_minimized_state_for_event(
        &tauri::WindowEvent::Destroyed,
        false
    ));

    assert!(should_sync_minimized_state_for_event(&normal_move, true));
    assert!(should_sync_minimized_state_for_event(&normal_resize, true));
    assert!(should_sync_minimized_state_for_event(
        &sentinel_move,
        false
    ));
    assert!(should_sync_minimized_state_for_event(&zero_resize, false));
    assert!(should_sync_minimized_state_for_event(
        &tauri::WindowEvent::Focused(true),
        false
    ));
    assert!(should_sync_minimized_state_for_event(
        &tauri::WindowEvent::Focused(false),
        false
    ));
}

#[test]
fn test_is_minimized_geometry_event_detects_zero_size_and_sentinel_coords() {
    assert!(is_minimized_geometry_event(&tauri::WindowEvent::Resized(
        tauri::PhysicalSize::new(0, 720)
    )));
    assert!(is_minimized_geometry_event(&tauri::WindowEvent::Resized(
        tauri::PhysicalSize::new(1280, 0)
    )));
    assert!(is_minimized_geometry_event(&tauri::WindowEvent::Moved(
        tauri::PhysicalPosition::new(-32000, 100)
    )));
    assert!(is_minimized_geometry_event(&tauri::WindowEvent::Moved(
        tauri::PhysicalPosition::new(100, -30000)
    )));

    assert!(!is_minimized_geometry_event(&tauri::WindowEvent::Resized(
        tauri::PhysicalSize::new(1280, 720)
    )));
    assert!(!is_minimized_geometry_event(&tauri::WindowEvent::Moved(
        tauri::PhysicalPosition::new(-1920, 0)
    )));
    assert!(!is_minimized_geometry_event(
        &tauri::WindowEvent::Destroyed
    ));
}

#[test]
fn test_apply_captured_window_metrics_tracks_monitor_dpi_and_preserves_normal_rect_when_maximized()
{
    let mut settings = storage::WindowSettings::default();

    // Normal capture on 200% DPI secondary monitor
    assert!(apply_captured_window_metrics(
        &mut settings,
        false,
        Some(r"\\.\DISPLAY2".to_string()),
        2.0,
        Some((2560, 1440)),
        Some((2200, 150)),
    ));
    assert_eq!(settings.window_width, 1280.0);
    assert_eq!(settings.window_height, 720.0);
    assert_eq!(settings.window_x, Some(2200.0));
    assert_eq!(settings.window_y, Some(150.0));
    assert!(!settings.window_maximized);
    assert_eq!(settings.window_monitor.as_deref(), Some(r"\\.\DISPLAY2"));

    // Maximizing on DISPLAY3 keeps normal rect intact while updating maximized + monitor
    assert!(apply_captured_window_metrics(
        &mut settings,
        true,
        Some(r"\\.\DISPLAY3".to_string()),
        1.5,
        Some((2560, 1400)),
        Some((0, 0)),
    ));
    assert_eq!(settings.window_width, 1280.0);
    assert_eq!(settings.window_height, 720.0);
    assert_eq!(settings.window_x, Some(2200.0));
    assert_eq!(settings.window_y, Some(150.0));
    assert!(settings.window_maximized);
    assert_eq!(settings.window_monitor.as_deref(), Some(r"\\.\DISPLAY3"));

    // Win32 minimized sentinel (-32000, -32000) and zero-size events are rejected
    assert!(!apply_captured_window_metrics(
        &mut settings,
        false,
        Some(r"\\.\DISPLAY1".to_string()),
        1.0,
        Some((1280, 720)),
        Some((-32000, -32000)),
    ));
    assert!(!apply_captured_window_metrics(
        &mut settings,
        false,
        Some(r"\\.\DISPLAY1".to_string()),
        1.0,
        Some((0, 0)),
        Some((100, 100)),
    ));
    assert_eq!(settings.window_monitor.as_deref(), Some(r"\\.\DISPLAY3"));

    // Transient sub-sanity sizes (below 320x240, e.g. Win32 minimized titlebar artifact) do not overwrite saved size
    assert!(apply_captured_window_metrics(
        &mut settings,
        false,
        Some(r"\\.\DISPLAY1".to_string()),
        1.0,
        Some((160, 28)),
        Some((100, 100)),
    ));
    assert_eq!(settings.window_width, 1280.0);
    assert_eq!(settings.window_height, 720.0);
}

#[test]
fn test_win11_taskbar_hd_matrix_captures_compact_metrics_and_updates_min_size() {
    const WIN11_TASKBAR_LOGICAL_PX: f64 = 48.0;

    // (phys_w, phys_h, scale, expected_min_w, expected_min_h)
    let cases = [
        (1600u32, 900u32, 1.00, 780.0, 520.0),
        (1600u32, 900u32, 1.25, 780.0, 520.0),
        (1366u32, 768u32, 1.00, 780.0, 520.0),
        (1366u32, 768u32, 1.25, 780.0, 520.0),
        (1366u32, 768u32, 1.50, 780.0, 464.0),
        (1280u32, 720u32, 1.00, 780.0, 520.0),
        (1280u32, 720u32, 1.25, 780.0, 520.0),
        (1280u32, 720u32, 1.50, 780.0, 432.0),
    ];

    let slot = AtomicU64::new(UNSET_MIN_SIZE_SLOT);

    for (phys_w, phys_h, scale, exp_min_w, exp_min_h) in cases {
        let work_h = phys_h - (WIN11_TASKBAR_LOGICAL_PX * scale).round() as u32;
        let expected_logical_w = f64::from(phys_w) / scale;
        let expected_logical_h = f64::from(work_h) / scale;

        // Capture must preserve valid work-area heights below 520px (e.g. 464px and 432px @150%).
        let mut settings = storage::WindowSettings::default();
        assert!(
            apply_captured_window_metrics(
                &mut settings,
                false,
                Some(r"\\.\DISPLAY1".to_string()),
                scale,
                Some((phys_w, work_h)),
                Some((0, 0)),
            ),
            "capture failed for {phys_w}x{phys_h} @{scale}x"
        );
        assert!(
            (settings.window_width - expected_logical_w).abs() < 1e-6
                && (settings.window_height - expected_logical_h).abs() < 1e-6,
            "captured logical size mismatch for {phys_w}x{phys_h} @{scale}x: got {}x{}",
            settings.window_width,
            settings.window_height
        );

        // Reset slot to verify exact effective_min resolution and deduplication per monitor.
        slot.store(UNSET_MIN_SIZE_SLOT, Ordering::SeqCst);
        let first = resolve_min_size_update(&slot, phys_w, work_h, scale);
        assert_eq!(
            first,
            Some((exp_min_w, exp_min_h)),
            "effective min_size mismatch for {phys_w}x{phys_h} @{scale}x"
        );
        slot.store(pack_min_size_slot(exp_min_w, exp_min_h), Ordering::SeqCst);
        assert_eq!(
            resolve_min_size_update(&slot, phys_w, work_h, scale),
            None,
            "unchanged monitor should skip redundant set_min_size"
        );
    }

    // Monitor/DPI transitions: 1600x900 @100% -> 1366x768 @150% -> 1280x720 @150% -> 1600x900 @125%
    let transition_slot = AtomicU64::new(pack_min_size_slot(780.0, 520.0));
    assert_eq!(
        resolve_min_size_update(&transition_slot, 1366, 696, 1.5),
        Some((780.0, 464.0))
    );
    transition_slot.store(pack_min_size_slot(780.0, 464.0), Ordering::SeqCst);
    assert_eq!(
        resolve_min_size_update(&transition_slot, 1280, 648, 1.5),
        Some((780.0, 432.0))
    );
    transition_slot.store(pack_min_size_slot(780.0, 432.0), Ordering::SeqCst);
    assert_eq!(
        resolve_min_size_update(&transition_slot, 1600, 840, 1.25),
        Some((780.0, 520.0))
    );
    // Degenerate zero-area monitor is ignored.
    assert_eq!(resolve_min_size_update(&transition_slot, 0, 648, 1.5), None);
}
