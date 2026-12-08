use super::*;

#[test]
fn test_resolve_window_graphics_tier_separates_three_modes() {
    assert_eq!(
        resolve_window_graphics_tier(false, true, true, false),
        WindowGraphicsTier::Focused
    );
    assert_eq!(
        resolve_window_graphics_tier(false, true, false, false),
        WindowGraphicsTier::Unfocused
    );
    assert_eq!(
        resolve_window_graphics_tier(true, true, true, false),
        WindowGraphicsTier::ZeroGpu
    );
    assert_eq!(
        resolve_window_graphics_tier(false, false, true, false),
        WindowGraphicsTier::ZeroGpu
    );
    assert_eq!(
        resolve_window_graphics_tier(false, true, true, true),
        WindowGraphicsTier::ZeroGpu
    );
    assert_eq!(
        resolve_window_graphics_tier(false, true, false, true),
        WindowGraphicsTier::ZeroGpu
    );
}

#[test]
fn test_evaluate_webview_power_policy_suspends_only_when_minimized_in_game() {
    assert_eq!(
        evaluate_webview_power_policy(false, true, true, false),
        WebviewPowerPolicy {
            controller_visible: true,
            should_suspend: false,
            low_memory_target: false,
        }
    );
    assert_eq!(
        evaluate_webview_power_policy(false, true, false, false),
        WebviewPowerPolicy {
            controller_visible: true,
            should_suspend: false,
            low_memory_target: false,
        }
    );
    assert_eq!(
        evaluate_webview_power_policy(true, true, false, false),
        WebviewPowerPolicy {
            controller_visible: false,
            should_suspend: false,
            low_memory_target: true,
        }
    );
    assert_eq!(
        evaluate_webview_power_policy(false, true, true, true),
        WebviewPowerPolicy {
            controller_visible: true,
            should_suspend: false,
            low_memory_target: true,
        }
    );
    assert_eq!(
        evaluate_webview_power_policy(true, true, false, true),
        WebviewPowerPolicy {
            controller_visible: false,
            should_suspend: true,
            low_memory_target: true,
        }
    );
    assert_eq!(
        evaluate_webview_power_policy(false, false, false, true),
        WebviewPowerPolicy {
            controller_visible: false,
            should_suspend: true,
            low_memory_target: true,
        }
    );
}

#[test]
fn test_power_policy_atomic_guard_and_restore_targets() {
    let focused = evaluate_webview_power_policy(false, true, true, false);
    let in_game_visible = evaluate_webview_power_policy(false, true, true, true);
    let minimized_out_of_game = evaluate_webview_power_policy(true, true, false, false);
    let minimized_in_game = evaluate_webview_power_policy(true, true, false, true);

    let slot = AtomicU8::new(minimized_in_game.encode());
    assert!(is_power_policy_current(&slot, minimized_in_game.encode()));
    slot.store(focused.encode(), Ordering::SeqCst);
    assert!(!is_power_policy_current(&slot, minimized_in_game.encode()));

    assert_eq!(
        WebviewPowerPolicy::decode_restore_targets(focused.encode()),
        (true, false)
    );
    assert_eq!(
        WebviewPowerPolicy::decode_restore_targets(in_game_visible.encode()),
        (true, true)
    );
    assert_eq!(
        WebviewPowerPolicy::decode_restore_targets(minimized_out_of_game.encode()),
        (false, true)
    );
    assert_eq!(
        WebviewPowerPolicy::decode_restore_targets(UNSET_POWER_POLICY),
        (true, false)
    );
}
