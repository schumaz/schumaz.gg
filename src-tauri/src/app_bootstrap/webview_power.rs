use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};

use tauri::Manager;

use super::window_events::WindowRuntimeState;

pub const UNSET_POWER_POLICY: u8 = u8::MAX;
pub const UNSET_POWER_POLICY_SLOT: u64 = UNSET_POWER_POLICY as u64;
const POLICY_BITS_MASK: u64 = 0xFF;

const fn pack_policy_slot(epoch: u64, encoded_policy: u8) -> u64 { (epoch << 8) | (encoded_policy as u64) }
const fn unpack_policy(slot: u64) -> u8 { (slot & POLICY_BITS_MASK) as u8 }
const fn next_epoch(slot: u64) -> u64 { (slot >> 8).wrapping_add(1) }

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WindowGraphicsTier {
    Focused,
    Unfocused,
    ZeroGpu,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct WebviewPowerPolicy {
    pub controller_visible: bool,
    pub should_suspend: bool,
    pub low_memory_target: bool,
}

impl WebviewPowerPolicy {
    pub const fn encode(self) -> u8 {
        (self.controller_visible as u8)
            | ((self.should_suspend as u8) << 1)
            | ((self.low_memory_target as u8) << 2)
    }

    /// Decodes `(controller_visible, low_memory_target)` from an encoded atomic slot value.
    /// Defaults to visible + normal memory when the slot was reset to `UNSET_POWER_POLICY`.
    pub const fn decode_restore_targets(encoded: u8) -> (bool, bool) {
        let controller_visible = (encoded & 1) != 0;
        let low_memory_target = encoded != UNSET_POWER_POLICY && (encoded & 4) != 0;
        (controller_visible, low_memory_target)
    }
}

/// Returns `true` when the atomic policy slot still holds `target_token` (epoch + policy).
pub(crate) fn is_power_policy_current(policy_slot: &AtomicU64, target_token: u64) -> bool {
    policy_slot.load(Ordering::SeqCst) == target_token
}

/// Resets the policy byte to `UNSET_POWER_POLICY` with an incremented epoch only if `target_token` matches.
pub(crate) fn reset_power_policy_if_current(policy_slot: &AtomicU64, target_token: u64) {
    let reset_val = pack_policy_slot(next_epoch(target_token), UNSET_POWER_POLICY);
    let _ = policy_slot.compare_exchange(target_token, reset_val, Ordering::SeqCst, Ordering::SeqCst);
}

/// Unconditionally clears the policy byte to `UNSET_POWER_POLICY` while advancing the monotonic epoch.
pub fn invalidate_power_policy_slot(policy_slot: &AtomicU64) {
    let _ = policy_slot.try_update(Ordering::SeqCst, Ordering::SeqCst, |cur| {
        Some(pack_policy_slot(next_epoch(cur), UNSET_POWER_POLICY))
    });
}

/// Atomically claims a policy transition with a strictly newer monotonic epoch if the policy byte changed.
pub(crate) fn claim_power_policy_transition(
    last_policy_slot: &AtomicU64,
    policy: WebviewPowerPolicy,
) -> Option<u64> {
    let target_encoded = policy.encode();
    let mut next_token = 0u64;
    last_policy_slot
        .try_update(Ordering::SeqCst, Ordering::SeqCst, |current| {
            if unpack_policy(current) == target_encoded {
                return None;
            }
            next_token = pack_policy_slot(next_epoch(current), target_encoded);
            Some(next_token)
        })
        .ok()
        .map(|_| next_token)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum SuspendCompletionOutcome {
    Suspended,
    ResumeAndRestore { visible: bool, low_mem: bool },
    RejectedReset,
    RejectedRestore { visible: bool, low_mem: bool },
}

/// Resolves the post-`TrySuspend` action against the live epoch-tagged slot so A→B→A transitions
/// that occurred while COM suspension was in flight still roll back stale callbacks.
pub(crate) fn resolve_try_suspend_completion(
    policy_slot: &AtomicU64,
    target_token: u64,
    succeeded: bool,
) -> SuspendCompletionOutcome {
    let current = policy_slot.load(Ordering::SeqCst);
    let current_policy = unpack_policy(current);
    if !succeeded {
        if current != target_token {
            let (visible, low_mem) = WebviewPowerPolicy::decode_restore_targets(current_policy);
            return SuspendCompletionOutcome::RejectedRestore { visible, low_mem };
        }
        reset_power_policy_if_current(policy_slot, target_token);
        return SuspendCompletionOutcome::RejectedReset;
    }
    if current != target_token {
        let (visible, low_mem) = WebviewPowerPolicy::decode_restore_targets(current_policy);
        return SuspendCompletionOutcome::ResumeAndRestore { visible, low_mem };
    }
    SuspendCompletionOutcome::Suspended
}

/// Returns `true` when the main window is minimized to the taskbar or hidden from view.
pub const fn is_window_minimized_or_hidden(is_minimized: bool, is_visible: bool) -> bool {
    is_minimized || !is_visible
}

/// Resolves the 3-tier graphics orchestration mode for the main window.
/// Side-by-side focus loss stays in `Unfocused` so loading bars and glass surfaces stay intact;
/// minimizing, hiding, or entering an active League match switches to `ZeroGpu`.
pub const fn resolve_window_graphics_tier(
    is_minimized: bool,
    is_visible: bool,
    is_focused: bool,
    is_in_game: bool,
) -> WindowGraphicsTier {
    if is_window_minimized_or_hidden(is_minimized, is_visible) || is_in_game {
        WindowGraphicsTier::ZeroGpu
    } else if !is_focused {
        WindowGraphicsTier::Unfocused
    } else {
        WindowGraphicsTier::Focused
    }
}

/// Computes the native WebView2 visibility, suspension, and memory target policy.
/// `TrySuspend` is requested only when minimized/hidden during an active match so side-by-side
/// windows and normal desktop browsing keep live updates intact.
/// `low_memory_target` is reserved for minimized/hidden/in-game states so visible side-by-side
/// windows do not thrash GPU/renderer caches on focus loss.
pub const fn evaluate_webview_power_policy(
    is_minimized: bool,
    is_visible: bool,
    is_focused: bool,
    is_in_game: bool,
) -> WebviewPowerPolicy {
    let _ = is_focused;
    let minimized_or_hidden = is_window_minimized_or_hidden(is_minimized, is_visible);
    WebviewPowerPolicy {
        controller_visible: !minimized_or_hidden,
        should_suspend: minimized_or_hidden && is_in_game,
        low_memory_target: minimized_or_hidden || is_in_game,
    }
}

pub fn apply_webview_power_policy_if_changed(
    window: &tauri::WebviewWindow,
    last_policy_slot: &Arc<AtomicU64>,
    policy: WebviewPowerPolicy,
) {
    let Some(target_token) = claim_power_policy_transition(last_policy_slot, policy) else {
        return;
    };
    apply_platform_webview_power(window, last_policy_slot, target_token, policy);
}

/// Synchronizes native WebView2 visibility/suspend/memory policy for `"main"` on the main UI thread
/// so background gameflow transitions serialize with `window_events` and never commit stale state.
pub fn sync_main_webview_power_state(app_handle: &tauri::AppHandle) {
    let handle = app_handle.clone();
    let _ = app_handle.run_on_main_thread(move || {
        let Some(window) = handle.get_webview_window("main") else {
            return;
        };
        let Some(runtime_state) = handle.try_state::<WindowRuntimeState>() else {
            return;
        };

        let is_minimized = window.is_minimized().unwrap_or(false);
        let is_visible = window.is_visible().unwrap_or(true);
        let is_focused = window.is_focused().unwrap_or(true);
        let is_in_game = crate::ws_listener::is_in_game_phase_active();

        let policy = evaluate_webview_power_policy(is_minimized, is_visible, is_focused, is_in_game);
        apply_webview_power_policy_if_changed(&window, &runtime_state.last_power_policy, policy);
    });
}

#[cfg(not(windows))]
fn apply_platform_webview_power(_w: &tauri::WebviewWindow, _s: &Arc<AtomicU64>, _t: u64, _p: WebviewPowerPolicy) {}

#[cfg(windows)]
fn apply_memory_usage_target(
    webview19: Option<&webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2_19>,
    low_memory_target: bool,
) {
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL,
    };

    if let Some(webview19) = webview19 {
        let level = if low_memory_target {
            COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW
        } else {
            COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL
        };
        let _ = unsafe { webview19.SetMemoryUsageTargetLevel(level) };
    }
}

#[cfg(windows)]
fn apply_platform_webview_power(
    window: &tauri::WebviewWindow,
    last_policy_slot: &Arc<AtomicU64>,
    target_token: u64,
    policy: WebviewPowerPolicy,
) {
    use webview2_com::Microsoft::Web::WebView2::Win32::{ICoreWebView2_3, ICoreWebView2_19};
    use webview2_com::TrySuspendCompletedHandler;
    use windows_core::{BOOL, Interface};

    let policy_slot = Arc::clone(last_policy_slot);
    if let Err(err) = window.with_webview(move |platform_webview| {
        if !is_power_policy_current(&policy_slot, target_token) {
            crate::logging::log_debug(
                "app.webview_power",
                format!("event=with_webview_skipped_stale target={target_token}"),
            );
            return;
        }

        let controller = platform_webview.controller();
        let Ok(core) = (unsafe { controller.CoreWebView2() }) else {
            reset_power_policy_if_current(&policy_slot, target_token);
            return;
        };

        let webview19 = core.cast::<ICoreWebView2_19>().ok();
        apply_memory_usage_target(webview19.as_ref(), policy.low_memory_target);

        if policy.should_suspend {
            let mut is_visible = BOOL::default();
            let needs_hide = unsafe { controller.IsVisible(&mut is_visible) }.is_err()
                || is_visible.as_bool();
            if needs_hide && let Err(err) = unsafe { controller.SetIsVisible(false) } {
                crate::logging::log_debug(
                    "app.webview_power",
                    format!("event=set_invisible_failed err={err}"),
                );
                reset_power_policy_if_current(&policy_slot, target_token);
                return;
            }
            if let Ok(webview3) = core.cast::<ICoreWebView2_3>() {
                let mut is_suspended = BOOL::default();
                let already_suspended = unsafe { webview3.IsSuspended(&mut is_suspended) }.is_ok()
                    && is_suspended.as_bool();
                if !already_suspended {
                    let retry_slot = Arc::clone(&policy_slot);
                    let controller_cb = controller.clone();
                    let webview3_cb = webview3.clone();
                    let webview19_cb = webview19.clone();
                    let handler = TrySuspendCompletedHandler::create(Box::new(
                        move |result, is_successful| {
                            let succeeded = result.is_ok() && is_successful;
                            match resolve_try_suspend_completion(
                                &retry_slot,
                                target_token,
                                succeeded,
                            ) {
                                SuspendCompletionOutcome::Suspended => {
                                    crate::logging::log_debug(
                                        "app.webview_power",
                                        "event=webview_suspended",
                                    );
                                }
                                SuspendCompletionOutcome::ResumeAndRestore { visible, low_mem } => {
                                    let _ = unsafe { webview3_cb.Resume() };
                                    apply_memory_usage_target(webview19_cb.as_ref(), low_mem);
                                    let _ = unsafe { controller_cb.SetIsVisible(visible) };
                                    crate::logging::log_debug(
                                        "app.webview_power",
                                        format!("event=webview_resumed_after_stale_suspend visible={visible} low_mem={low_mem}"),
                                    );
                                }
                                SuspendCompletionOutcome::RejectedReset => {
                                    crate::logging::log_debug(
                                        "app.webview_power",
                                        format!("event=try_suspend_rejected ok={is_successful} err={:?}", result.err()),
                                    );
                                }
                                SuspendCompletionOutcome::RejectedRestore { visible, low_mem } => {
                                    crate::logging::log_debug(
                                        "app.webview_power",
                                        format!("event=try_suspend_rejected_stale ok={is_successful} err={:?} visible={visible} low_mem={low_mem}", result.err()),
                                    );
                                    apply_memory_usage_target(webview19_cb.as_ref(), low_mem);
                                    let _ = unsafe { controller_cb.SetIsVisible(visible) };
                                }
                            }
                            Ok(())
                        },
                    ));
                    if let Err(err) = unsafe { webview3.TrySuspend(&handler) } {
                        crate::logging::log_debug(
                            "app.webview_power",
                            format!("event=try_suspend_invoke_failed err={err}"),
                        );
                        reset_power_policy_if_current(&policy_slot, target_token);
                    }
                }
            }
        } else {
            if let Ok(webview3) = core.cast::<ICoreWebView2_3>() {
                let mut is_suspended = BOOL::default();
                if unsafe { webview3.IsSuspended(&mut is_suspended) }.is_ok()
                    && is_suspended.as_bool()
                {
                    let _ = unsafe { webview3.Resume() };
                }
            }
            let mut is_visible = BOOL::default();
            let needs_vis_update = unsafe { controller.IsVisible(&mut is_visible) }.is_err()
                || is_visible.as_bool() != policy.controller_visible;
            if needs_vis_update {
                let _ = unsafe { controller.SetIsVisible(policy.controller_visible) };
            }
        }
    }) {
        crate::logging::log_debug(
            "app.webview_power",
            format!("event=with_webview_failed err={err}"),
        );
        reset_power_policy_if_current(last_policy_slot, target_token);
    }
}

#[cfg(test)]
#[path = "webview_power_tests.rs"]
mod tests;
