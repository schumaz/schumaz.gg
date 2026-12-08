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

#[test]
fn test_claim_power_policy_transition_deduplicates_and_guards_reordered_closures() {
    let focused = evaluate_webview_power_policy(false, true, true, false);
    let in_game_visible = evaluate_webview_power_policy(false, true, true, true);
    let minimized_out_of_game = evaluate_webview_power_policy(true, true, false, false);
    let minimized_in_game = evaluate_webview_power_policy(true, true, false, true);

    let slot = AtomicU8::new(UNSET_POWER_POLICY);

    let t1_target =
        claim_power_policy_transition(&slot, minimized_out_of_game).expect("initial claim");
    assert_eq!(
        claim_power_policy_transition(&slot, minimized_out_of_game),
        None
    );

    // Rapid transition: minimized in-game queues a closure, then window restores and match ends.
    let t2_target = claim_power_policy_transition(&slot, minimized_in_game).expect("minimize claim");
    let t3_target = claim_power_policy_transition(&slot, in_game_visible).expect("restore claim");
    let t4_target = claim_power_policy_transition(&slot, focused).expect("post-game claim");

    // Earlier closures running out of order on the UI thread must observe stale slots and abort.
    assert!(!is_power_policy_current(&slot, t1_target));
    assert!(!is_power_policy_current(&slot, t2_target));
    assert!(!is_power_policy_current(&slot, t3_target));
    assert!(is_power_policy_current(&slot, t4_target));

    // Stale error cleanup must not clobber a newer in-flight policy, while current cleanup resets.
    reset_power_policy_if_current(&slot, t2_target);
    assert_eq!(slot.load(Ordering::SeqCst), t4_target);
    reset_power_policy_if_current(&slot, t4_target);
    assert_eq!(slot.load(Ordering::SeqCst), UNSET_POWER_POLICY);
}

#[test]
fn test_resolve_try_suspend_completion_rolls_back_in_flight_policy_changes() {
    let focused = evaluate_webview_power_policy(false, true, true, false);
    let in_game_visible = evaluate_webview_power_policy(false, true, true, true);
    let minimized_out_of_game = evaluate_webview_power_policy(true, true, false, false);
    let minimized_in_game = evaluate_webview_power_policy(true, true, false, true);
    let suspend_target = minimized_in_game.encode();

    // 1. Normal completion while minimized in-game stays suspended.
    let slot = AtomicU8::new(suspend_target);
    assert_eq!(
        resolve_try_suspend_completion(&slot, suspend_target, true),
        SuspendCompletionOutcome::Suspended
    );
    assert_eq!(slot.load(Ordering::SeqCst), suspend_target);

    // 2. Window restored while still in-game before TrySuspend callback fires -> resume + show + keep low mem.
    slot.store(in_game_visible.encode(), Ordering::SeqCst);
    assert_eq!(
        resolve_try_suspend_completion(&slot, suspend_target, true),
        SuspendCompletionOutcome::ResumeAndRestore {
            visible: true,
            low_mem: true,
        }
    );

    // 3. Match ended while minimized before TrySuspend callback fires -> resume + keep hidden + low mem.
    slot.store(minimized_out_of_game.encode(), Ordering::SeqCst);
    assert_eq!(
        resolve_try_suspend_completion(&slot, suspend_target, true),
        SuspendCompletionOutcome::ResumeAndRestore {
            visible: false,
            low_mem: true,
        }
    );

    // 4. Slot reset to UNSET_POWER_POLICY during teardown/recreate -> resume + restore visible/normal mem.
    slot.store(UNSET_POWER_POLICY, Ordering::SeqCst);
    assert_eq!(
        resolve_try_suspend_completion(&slot, suspend_target, true),
        SuspendCompletionOutcome::ResumeAndRestore {
            visible: true,
            low_mem: false,
        }
    );

    // 5. TrySuspend rejected while still targeting suspend -> reset slot so next sync retries.
    slot.store(suspend_target, Ordering::SeqCst);
    assert_eq!(
        resolve_try_suspend_completion(&slot, suspend_target, false),
        SuspendCompletionOutcome::RejectedReset
    );
    assert_eq!(slot.load(Ordering::SeqCst), UNSET_POWER_POLICY);

    // 6. TrySuspend rejected after user already focused window -> restore visibility without clobbering slot.
    slot.store(focused.encode(), Ordering::SeqCst);
    assert_eq!(
        resolve_try_suspend_completion(&slot, suspend_target, false),
        SuspendCompletionOutcome::RejectedRestore {
            visible: true,
            low_mem: false,
        }
    );
    assert_eq!(slot.load(Ordering::SeqCst), focused.encode());
}
