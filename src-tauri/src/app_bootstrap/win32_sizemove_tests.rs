use super::*;

#[test]
fn test_window_pos_passes_through_outside_sizemove_and_for_lifecycle_or_noop_flags() {
    let mut throttle = SizeMoveThrottle::new(RESIZE_THROTTLE_MS);
    assert!(!throttle.is_in_sizemove());
    assert_eq!(
        throttle.on_window_pos_changed(false, true, false, 10),
        WindowPosAction::ForwardUnchanged
    );

    throttle.on_enter_sizemove();
    assert!(throttle.is_in_sizemove());
    assert_eq!(
        throttle.on_window_pos_changed(true, true, false, 10),
        WindowPosAction::ForwardUnchanged
    );
    assert_eq!(
        throttle.on_window_pos_changed(false, true, true, 10),
        WindowPosAction::ForwardUnchanged
    );
    assert_eq!(throttle.on_exit_sizemove(), None);
}

#[test]
fn test_pure_drag_coalesces_all_moves_until_sizemove_exit() {
    let mut throttle = SizeMoveThrottle::new(RESIZE_THROTTLE_MS);
    throttle.on_enter_sizemove();

    throttle.note_deferred_move();
    for tick_ms in 0..20 {
        assert_eq!(
            throttle.on_window_pos_changed(false, true, false, tick_ms),
            WindowPosAction::SwallowPureMove
        );
    }
    assert_eq!(throttle.take_timer_flush(20), None);
    assert_eq!(
        throttle.on_exit_sizemove(),
        Some(DeferredSizeMoveFlush {
            moved: true,
            resized: false,
        })
    );
    assert!(!throttle.is_in_sizemove());
    assert_eq!(throttle.on_exit_sizemove(), None);
}

#[test]
fn test_resize_throttles_to_cadence_and_timer_flushes_pending_resize_and_move() {
    let mut throttle = SizeMoveThrottle::new(32);
    throttle.on_enter_sizemove();

    assert_eq!(
        throttle.on_window_pos_changed(false, false, true, 100),
        WindowPosAction::ForwardResize
    );
    assert_eq!(
        throttle.on_window_pos_changed(false, false, true, 110),
        WindowPosAction::SwallowAndArmResizeTimer
    );
    assert_eq!(
        throttle.on_window_pos_changed(false, false, true, 120),
        WindowPosAction::SwallowAndArmResizeTimer
    );
    assert_eq!(
        throttle.on_window_pos_changed(false, false, true, 132),
        WindowPosAction::ForwardResize
    );
    assert_eq!(throttle.take_timer_flush(132), None);

    // Top-left border resize changes both position and size, then stalls before exit.
    assert_eq!(
        throttle.on_window_pos_changed(false, false, false, 140),
        WindowPosAction::SwallowAndArmResizeTimer
    );
    assert_eq!(
        throttle.take_timer_flush(164),
        Some(DeferredSizeMoveFlush {
            moved: true,
            resized: true,
        })
    );
    assert_eq!(throttle.on_exit_sizemove(), None);

    // Trailing un-flushed resize flushes once on exit.
    throttle.on_enter_sizemove();
    assert_eq!(
        throttle.on_window_pos_changed(false, false, true, 200),
        WindowPosAction::ForwardResize
    );
    assert_eq!(
        throttle.on_window_pos_changed(false, false, false, 205),
        WindowPosAction::SwallowAndArmResizeTimer
    );
    assert_eq!(
        throttle.on_exit_sizemove(),
        Some(DeferredSizeMoveFlush {
            moved: true,
            resized: true,
        })
    );
}

#[cfg(windows)]
#[test]
fn test_subclass_bypasses_pointer_and_non_sizemove_messages_without_overhead() {
    use windows::Win32::UI::WindowsAndMessaging::{
        SIZE_MAXIMIZED, SIZE_MINIMIZED, SIZE_RESTORED, WM_CANCELMODE, WM_ENTERSIZEMOVE,
        WM_EXITSIZEMOVE, WM_INPUT, WM_LBUTTONDOWN, WM_LBUTTONUP, WM_MOUSEACTIVATE, WM_MOUSEHWHEEL,
        WM_MOUSEMOVE, WM_MOUSEWHEEL, WM_MOVE, WM_MOVING, WM_NCDESTROY, WM_NCHITTEST, WM_NCMOUSEMOVE,
        WM_PARENTNOTIFY, WM_POINTERDOWN, WM_POINTERUP, WM_POINTERUPDATE, WM_RBUTTONDOWN,
        WM_SETCURSOR, WM_SIZE, WM_SIZING, WM_TIMER, WM_WINDOWPOSCHANGED,
    };

    for pointer_or_input_msg in [
        WM_MOUSEMOVE,
        WM_NCMOUSEMOVE,
        WM_NCHITTEST,
        WM_SETCURSOR,
        WM_LBUTTONDOWN,
        WM_LBUTTONUP,
        WM_RBUTTONDOWN,
        WM_MOUSEWHEEL,
        WM_MOUSEHWHEEL,
        WM_MOUSEACTIVATE,
        WM_POINTERUPDATE,
        WM_POINTERDOWN,
        WM_POINTERUP,
        WM_INPUT,
        WM_PARENTNOTIFY,
    ] {
        assert!(
            !hook::should_inspect_message(pointer_or_input_msg, 0),
            "pointer/input message 0x{pointer_or_input_msg:04X} must bypass sizemove subclass"
        );
    }

    assert!(!hook::should_inspect_message(
        WM_SIZE,
        SIZE_MINIMIZED as usize
    ));
    assert!(!hook::should_inspect_message(
        WM_SIZE,
        SIZE_MAXIMIZED as usize
    ));
    assert!(!hook::should_inspect_message(
        WM_TIMER,
        hook::RESIZE_FLUSH_TIMER_ID + 1
    ));

    for sizemove_msg in [
        WM_NCDESTROY,
        WM_ENTERSIZEMOVE,
        WM_EXITSIZEMOVE,
        WM_CANCELMODE,
        WM_MOVING,
        WM_SIZING,
        WM_WINDOWPOSCHANGED,
        WM_MOVE,
    ] {
        assert!(hook::should_inspect_message(sizemove_msg, 0));
    }
    assert!(hook::should_inspect_message(
        WM_SIZE,
        SIZE_RESTORED as usize
    ));
    assert!(hook::should_inspect_message(
        WM_TIMER,
        hook::RESIZE_FLUSH_TIMER_ID
    ));
}
