use super::*;

fn primary_1080p() -> MonitorRect {
    MonitorRect {
        name: Some(r"\\.\DISPLAY1".to_string()),
        x: 0.0,
        y: 0.0,
        width: 1920.0,
        height: 1040.0,
        scale_factor: 1.0,
        is_primary: true,
    }
}

fn secondary_4k_200pct() -> MonitorRect {
    MonitorRect {
        name: Some(r"\\.\DISPLAY2".to_string()),
        x: 1920.0,
        y: 0.0,
        width: 3840.0,
        height: 2080.0,
        scale_factor: 2.0,
        is_primary: false,
    }
}

#[test]
fn test_first_launch_centers_default_1280x720_on_primary_monitor() {
    let monitors = vec![secondary_4k_200pct(), primary_1080p()];
    let res = validate_window_bounds(&WindowSettings::default(), &monitors);

    assert_eq!(res.width, 1280.0);
    assert_eq!(res.height, 720.0);
    assert_eq!(res.min_width, 780.0);
    assert_eq!(res.min_height, 520.0);
    assert_eq!(res.x, Some(320));
    assert_eq!(res.y, Some(160));
    assert_eq!(res.scale_factor, 1.0);
    assert_eq!(res.monitor_name.as_deref(), Some(r"\\.\DISPLAY1"));
    assert!(!res.maximized);
    assert!(res.center);
}

#[test]
fn test_restores_exact_position_size_and_mixed_dpi_secondary_monitor() {
    let monitors = vec![primary_1080p(), secondary_4k_200pct()];
    let saved = WindowSettings {
        window_width: 1320.0,
        window_height: 760.0,
        window_x: Some(2200.0),
        window_y: Some(150.0),
        window_maximized: false,
        window_monitor: Some(r"\\.\DISPLAY2".to_string()),
    };

    let res = validate_window_bounds(&saved, &monitors);
    assert_eq!(res.width, 1320.0);
    assert_eq!(res.height, 760.0);
    assert_eq!(res.x, Some(2200));
    assert_eq!(res.y, Some(150));
    assert_eq!(res.scale_factor, 2.0);
    assert_eq!(res.monitor_name.as_deref(), Some(r"\\.\DISPLAY2"));
    assert!(!res.maximized);
    assert!(!res.center);
}

#[test]
fn test_maximized_window_moved_to_secondary_monitor_centers_normal_rect_on_saved_monitor() {
    let monitors = vec![primary_1080p(), secondary_4k_200pct()];
    // Window was unmaximized on primary (100, 100), then moved/maximized on DISPLAY2.
    let saved = WindowSettings {
        window_width: 1280.0,
        window_height: 720.0,
        window_x: Some(100.0),
        window_y: Some(100.0),
        window_maximized: true,
        window_monitor: Some(r"\\.\DISPLAY2".to_string()),
    };

    let res = validate_window_bounds(&saved, &monitors);
    // 1280x720 at 2.0x = 2560x1440 physical; centered on [1920..5760, 0..2080] => (2560, 320).
    assert_eq!(res.width, 1280.0);
    assert_eq!(res.height, 720.0);
    assert_eq!(res.x, Some(2560));
    assert_eq!(res.y, Some(320));
    assert_eq!(res.scale_factor, 2.0);
    assert_eq!(res.monitor_name.as_deref(), Some(r"\\.\DISPLAY2"));
    assert!(res.maximized);
    assert!(res.center);
}

#[test]
fn test_disconnected_saved_monitor_falls_back_to_centered_1280x720_clamped_on_primary() {
    // Primary laptop screen: 1920x1080 @ 150% DPI with taskbar => 1920x1020 physical (1280x680 logical).
    let laptop_primary = MonitorRect {
        name: Some(r"\\.\DISPLAY1".to_string()),
        x: 0.0,
        y: 0.0,
        width: 1920.0,
        height: 1020.0,
        scale_factor: 1.5,
        is_primary: true,
    };
    let monitors = vec![laptop_primary];

    let disconnected = WindowSettings {
        window_width: 1600.0,
        window_height: 950.0,
        window_x: Some(2500.0),
        window_y: Some(180.0),
        window_maximized: true,
        window_monitor: Some(r"\\.\DISPLAY3".to_string()),
    };

    let res = validate_window_bounds(&disconnected, &monitors);
    // Fallback starts at 1280x720 and clamps safely to the 1280x680 logical work area.
    assert_eq!(res.width, 1280.0);
    assert_eq!(res.height, 680.0);
    assert_eq!(res.x, Some(0));
    assert_eq!(res.y, Some(0));
    assert_eq!(res.scale_factor, 1.5);
    assert_eq!(res.monitor_name.as_deref(), Some(r"\\.\DISPLAY1"));
    assert!(res.maximized);
    assert!(res.center);
}

#[test]
fn test_titlebar_clamping_and_negative_x_left_monitor() {
    let left_monitor = MonitorRect {
        name: Some(r"\\.\DISPLAY2".to_string()),
        x: -1920.0,
        y: 0.0,
        width: 1920.0,
        height: 1040.0,
        scale_factor: 1.0,
        is_primary: false,
    };
    let monitors = vec![primary_1080p(), left_monitor];

    let saved = WindowSettings {
        window_width: 1200.0,
        window_height: 700.0,
        window_x: Some(-1600.0),
        window_y: Some(-45.0),
        window_maximized: false,
        window_monitor: Some(r"\\.\DISPLAY2".to_string()),
    };

    let res = validate_window_bounds(&saved, &monitors);
    assert_eq!(res.x, Some(-1600));
    assert_eq!(res.y, Some(0));
    assert_eq!(res.monitor_name.as_deref(), Some(r"\\.\DISPLAY2"));
    assert!(!res.center);
}

#[test]
fn test_win11_taskbar_hd_matrix_clamps_work_area_and_effective_min_size() {
    const WIN11_TASKBAR_LOGICAL_PX: f64 = 48.0;

    // (phys_w, phys_h, scale, expected_default_w, expected_default_h, expected_min_w, expected_min_h)
    let cases = [
        (1600.0, 900.0, 1.00, 1280.0, 720.0, 780.0, 520.0),
        (1600.0, 900.0, 1.25, 1280.0, 672.0, 780.0, 520.0),
        (1366.0, 768.0, 1.00, 1280.0, 720.0, 780.0, 520.0),
        (1366.0, 768.0, 1.25, 1092.0, 566.0, 780.0, 520.0),
        (1366.0, 768.0, 1.50, 910.0, 464.0, 780.0, 464.0),
        (1280.0, 720.0, 1.00, 1280.0, 672.0, 780.0, 520.0),
        (1280.0, 720.0, 1.25, 1024.0, 528.0, 780.0, 520.0),
        (1280.0, 720.0, 1.50, 853.0, 432.0, 780.0, 432.0),
    ];

    for (phys_w, phys_h, scale, exp_w, exp_h, exp_min_w, exp_min_h) in cases {
        let work_h = phys_h - (WIN11_TASKBAR_LOGICAL_PX * scale).round();
        let monitor = MonitorRect {
            name: Some(r"\\.\DISPLAY1".to_string()),
            x: 0.0,
            y: 0.0,
            width: phys_w,
            height: work_h,
            scale_factor: scale,
            is_primary: true,
        };
        let monitors = [monitor];

        // 1. Default 1280x720 clamps cleanly inside the physical work-area with effective min_size.
        let default_res = validate_window_bounds(&WindowSettings::default(), &monitors);
        assert_eq!(
            (
                default_res.width,
                default_res.height,
                default_res.min_width,
                default_res.min_height,
            ),
            (exp_w, exp_h, exp_min_w, exp_min_h),
            "default launch mismatch for {phys_w}x{phys_h} @{scale}x"
        );
        assert!((default_res.width * scale).round() <= phys_w);
        assert!((default_res.height * scale).round() <= work_h);
        assert!(default_res.y.unwrap_or(-1) >= 0);

        // 2. Undersized saved bounds clamp up to effective_min (never exceeding work-area).
        let tiny_saved = WindowSettings {
            window_width: 700.0,
            window_height: 400.0,
            window_x: Some(0.0),
            window_y: Some(0.0),
            window_maximized: false,
            window_monitor: Some(r"\\.\DISPLAY1".to_string()),
        };
        let tiny_res = validate_window_bounds(&tiny_saved, &monitors);
        assert_eq!(
            (tiny_res.width, tiny_res.height),
            (exp_min_w, exp_min_h),
            "undersized clamp mismatch for {phys_w}x{phys_h} @{scale}x"
        );
        assert!((tiny_res.height * scale).round() <= work_h);
    }

    // Restoring a saved 860x464 window on 1366x768 @150% preserves its exact width & height.
    let hd_150 = [MonitorRect {
        name: Some(r"\\.\DISPLAY1".to_string()),
        x: 0.0,
        y: 0.0,
        width: 1366.0,
        height: 696.0,
        scale_factor: 1.5,
        is_primary: true,
    }];
    let saved_compact = WindowSettings {
        window_width: 860.0,
        window_height: 464.0,
        window_x: Some(24.0),
        window_y: Some(0.0),
        window_maximized: false,
        window_monitor: Some(r"\\.\DISPLAY1".to_string()),
    };
    let restored = validate_window_bounds(&saved_compact, &hd_150);
    assert_eq!(
        (
            restored.width,
            restored.height,
            restored.min_width,
            restored.min_height,
        ),
        (860.0, 464.0, 780.0, 464.0)
    );
    assert_eq!((restored.x, restored.y), (Some(24), Some(0)));
}

#[test]
fn test_absolute_sanity_floor_and_empty_monitors_fallback() {
    let tiny_monitor = [MonitorRect {
        name: Some(r"\\.\DISPLAY1".to_string()),
        x: 0.0,
        y: 0.0,
        width: 200.0,
        height: 150.0,
        scale_factor: 1.0,
        is_primary: true,
    }];
    let res = validate_window_bounds(&WindowSettings::default(), &tiny_monitor);
    assert_eq!(
        (res.width, res.height, res.min_width, res.min_height),
        (
            MIN_SANITY_WINDOW_WIDTH,
            MIN_SANITY_WINDOW_HEIGHT,
            MIN_SANITY_WINDOW_WIDTH,
            MIN_SANITY_WINDOW_HEIGHT,
        )
    );

    let no_monitors = validate_window_bounds(
        &WindowSettings {
            window_width: 500.0,
            window_height: 400.0,
            ..WindowSettings::default()
        },
        &[],
    );
    assert_eq!(
        (
            no_monitors.width,
            no_monitors.height,
            no_monitors.min_width,
            no_monitors.min_height,
        ),
        (
            MIN_WINDOW_WIDTH,
            MIN_WINDOW_HEIGHT,
            MIN_WINDOW_WIDTH,
            MIN_WINDOW_HEIGHT,
        )
    );
}
