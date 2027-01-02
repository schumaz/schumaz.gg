/// Validates whether a top-level WebView navigation target belongs to an allowed local app origin.
///
/// Validates structured URL components (`scheme`, `host_str`, `port`, and absence of credentials)
/// rather than string prefixes to prevent host/port spoofing (e.g., `http://tauri.localhost.evil.com`
/// or `http://localhost:14200`).
pub fn is_allowed_app_navigation_url(url: &tauri::Url, is_dev: bool) -> bool {
    if !url.username().is_empty() || url.password().is_some() {
        return false;
    }

    match (url.scheme(), url.host_str(), url.port()) {
        ("tauri", Some("localhost"), None) => true,
        ("http" | "https", Some("tauri.localhost"), None) => true,
        ("http", Some("localhost"), Some(1420)) => is_dev,
        _ => false,
    }
}

/// Applies native WebView2 hardening settings and immediate COM event guards to the main window.
///
/// No-op on non-Windows targets. Never panics on COM errors; failures are logged at debug level.
pub fn apply_webview_hardening(window: &tauri::WebviewWindow) {
    apply_platform_webview_hardening(window, cfg!(debug_assertions));
}

#[cfg(any(windows, test))]
const VK_F3: u32 = 0x72;
#[cfg(any(windows, test))]
const VK_F5: u32 = 0x74;
#[cfg(any(windows, test))]
const VK_F7: u32 = 0x76;
#[cfg(any(windows, test))]
const VK_F12: u32 = 0x7B;
#[cfg(any(windows, test))]
const VK_BROWSER_FORWARD: u32 = 0xA7;
#[cfg(any(windows, test))]
const VK_BROWSER_REFRESH: u32 = 0xA8;
#[cfg(any(windows, test))]
const VK_BROWSER_STOP: u32 = 0xA9;
#[cfg(any(windows, test))]
const VK_BROWSER_SEARCH: u32 = 0xAA;
#[cfg(any(windows, test))]
const VK_BROWSER_FAVORITES: u32 = 0xAB;
#[cfg(any(windows, test))]
const VK_BROWSER_HOME: u32 = 0xAC;

/// Fallback virtual-key filter used only on older WebView2 runtimes that lack
/// `ICoreWebView2AcceleratorKeyPressedEventArgs2::SetIsBrowserAcceleratorKeyEnabled`.
///
/// Intentionally excludes app shortcuts (`Alt+Left`, `Ctrl+1..6`, `Ctrl+K`, `/`) and
/// standard text-editing keys (`Ctrl+C/V/X/A/Z`).
#[cfg(any(windows, test))]
const fn is_unconditional_browser_virtual_key(virtual_key: u32) -> bool {
    matches!(
        virtual_key,
        VK_F3
            | VK_F5
            | VK_F7
            | VK_F12
            | VK_BROWSER_FORWARD
            | VK_BROWSER_REFRESH
            | VK_BROWSER_STOP
            | VK_BROWSER_SEARCH
            | VK_BROWSER_FAVORITES
            | VK_BROWSER_HOME
    )
}

#[cfg(not(windows))]
fn apply_platform_webview_hardening(_window: &tauri::WebviewWindow, _is_dev: bool) {}

#[cfg(windows)]
fn apply_platform_webview_hardening(window: &tauri::WebviewWindow, is_dev: bool) {
    if let Err(err) = window.with_webview(move |platform_webview| {
        let controller = platform_webview.controller();
        let Ok(core) = (unsafe { controller.CoreWebView2() }) else {
            crate::logging::log_debug(
                "app.webview_hardening",
                "event=core_webview2_unavailable",
            );
            return;
        };

        apply_webview_settings(&core, is_dev);
        if !is_dev {
            attach_release_event_guards(&controller, &core);
        }
    }) {
        crate::logging::log_debug(
            "app.webview_hardening",
            format!("event=with_webview_failed err={err}"),
        );
    }
}

#[cfg(windows)]
fn apply_webview_settings(
    core: &webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2,
    is_dev: bool,
) {
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        ICoreWebView2Settings3, ICoreWebView2Settings4, ICoreWebView2Settings5,
        ICoreWebView2Settings6,
    };
    use windows_core::Interface;

    let Ok(settings) = (unsafe { core.Settings() }) else {
        crate::logging::log_debug("app.webview_hardening", "event=settings_unavailable");
        return;
    };

    let _ = unsafe { settings.SetIsStatusBarEnabled(false) };
    let _ = unsafe { settings.SetIsZoomControlEnabled(false) };
    let _ = unsafe { settings.SetIsBuiltInErrorPageEnabled(false) };
    let _ = unsafe { settings.SetAreHostObjectsAllowed(false) };

    if !is_dev {
        let _ = unsafe { settings.SetAreDefaultContextMenusEnabled(false) };
        let _ = unsafe { settings.SetAreDevToolsEnabled(false) };
        if let Ok(settings3) = settings.cast::<ICoreWebView2Settings3>() {
            let _ = unsafe { settings3.SetAreBrowserAcceleratorKeysEnabled(false) };
        }
    }

    if let Ok(settings4) = settings.cast::<ICoreWebView2Settings4>() {
        let _ = unsafe { settings4.SetIsGeneralAutofillEnabled(false) };
        let _ = unsafe { settings4.SetIsPasswordAutosaveEnabled(false) };
    }

    if let Ok(settings5) = settings.cast::<ICoreWebView2Settings5>() {
        let _ = unsafe { settings5.SetIsPinchZoomEnabled(false) };
    }

    if let Ok(settings6) = settings.cast::<ICoreWebView2Settings6>() {
        let _ = unsafe { settings6.SetIsSwipeNavigationEnabled(false) };
    }
}

/// Registers immediate COM event handlers in release builds to cover the initial page load
/// where `ICoreWebView2Settings*` updates applied after `.build()` only take effect on the
/// next top-level navigation.
#[cfg(windows)]
fn attach_release_event_guards(
    controller: &webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Controller,
    core: &webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2,
) {
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        COREWEBVIEW2_KEY_EVENT_KIND, COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN,
        COREWEBVIEW2_KEY_EVENT_KIND_SYSTEM_KEY_DOWN, ICoreWebView2_11,
        ICoreWebView2AcceleratorKeyPressedEventArgs2,
    };
    use webview2_com::{AcceleratorKeyPressedEventHandler, ContextMenuRequestedEventHandler};
    use windows_core::Interface;

    if let Ok(webview11) = core.cast::<ICoreWebView2_11>() {
        let mut token = 0i64;
        let handler = ContextMenuRequestedEventHandler::create(Box::new(|_sender, args| {
            if let Some(args) = args {
                let _ = unsafe { args.SetHandled(true) };
            }
            Ok(())
        }));
        if let Err(err) = unsafe { webview11.add_ContextMenuRequested(&handler, &mut token) } {
            crate::logging::log_debug(
                "app.webview_hardening",
                format!("event=context_menu_guard_failed err={err}"),
            );
        }
    }

    let mut accel_token = 0i64;
    let accel_handler = AcceleratorKeyPressedEventHandler::create(Box::new(|_sender, args| {
        let Some(args) = args else {
            return Ok(());
        };

        // Preferred WebView2 API: disables browser accelerators (F5, F12, Ctrl+R/P/F/S/U,
        // Ctrl+Shift+I/J/C, Zoom, etc.) immediately without blocking DOM events
        // (`Alt+ArrowLeft`, `Ctrl+1..6`, `Ctrl+K`) or text editing (`Ctrl+C/V/X/A/Z`).
        if let Ok(args2) = args.cast::<ICoreWebView2AcceleratorKeyPressedEventArgs2>() {
            let _ = unsafe { args2.SetIsBrowserAcceleratorKeyEnabled(false) };
            return Ok(());
        }

        // Legacy runtime fallback: suppress only unconditional browser function keys on key-down.
        let mut kind = COREWEBVIEW2_KEY_EVENT_KIND::default();
        let mut virtual_key = 0u32;
        if unsafe { args.KeyEventKind(&mut kind) }.is_ok()
            && matches!(
                kind,
                COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN | COREWEBVIEW2_KEY_EVENT_KIND_SYSTEM_KEY_DOWN
            )
            && unsafe { args.VirtualKey(&mut virtual_key) }.is_ok()
            && is_unconditional_browser_virtual_key(virtual_key)
        {
            let _ = unsafe { args.SetHandled(true) };
        }
        Ok(())
    }));

    if let Err(err) = unsafe { controller.add_AcceleratorKeyPressed(&accel_handler, &mut accel_token) } {
        crate::logging::log_debug(
            "app.webview_hardening",
            format!("event=accelerator_guard_failed err={err}"),
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn assert_nav_allowed(raw_url: &str, is_dev: bool, expected: bool) {
        let parsed = match tauri::Url::parse(raw_url) {
            Ok(url) => url,
            Err(err) => panic!("test URL '{raw_url}' should parse: {err}"),
        };
        assert_eq!(
            is_allowed_app_navigation_url(&parsed, is_dev),
            expected,
            "unexpected navigation policy for '{raw_url}' (is_dev={is_dev})"
        );
    }

    #[test]
    fn test_is_allowed_app_navigation_url_accepts_official_app_origins() {
        for is_dev in [false, true] {
            assert_nav_allowed("tauri://localhost", is_dev, true);
            assert_nav_allowed("tauri://localhost/index.html?tab=profile#top", is_dev, true);
            assert_nav_allowed("http://tauri.localhost/", is_dev, true);
            assert_nav_allowed("https://tauri.localhost/ranked", is_dev, true);
        }
        assert_nav_allowed("http://localhost:1420/", true, true);
        assert_nav_allowed("http://localhost:1420/index.html?debug=1", true, true);
    }

    #[test]
    fn test_is_allowed_app_navigation_url_rejects_dev_origin_in_release_and_spoofed_urls() {
        // Dev server must never be allowed in release builds
        assert_nav_allowed("http://localhost:1420/", false, false);

        // Wrong ports, schemes, or spoofed host prefixes
        for is_dev in [false, true] {
            assert_nav_allowed("http://localhost:14200/", is_dev, false);
            assert_nav_allowed("http://localhost/", is_dev, false);
            assert_nav_allowed("https://localhost:1420/", is_dev, false);
            assert_nav_allowed("http://127.0.0.1:1420/", is_dev, false);
            assert_nav_allowed("http://tauri.localhost.evil.com/", is_dev, false);
            assert_nav_allowed("https://tauri.localhost.evil.com/", is_dev, false);
            assert_nav_allowed("http://tauri.localhost:8080/", is_dev, false);
            assert_nav_allowed("tauri://localhost:1420/", is_dev, false);
            assert_nav_allowed("tauri://evil.localhost/", is_dev, false);

            // Embedded credentials must always be rejected
            assert_nav_allowed("http://user@tauri.localhost/", is_dev, false);
            assert_nav_allowed("http://user:pass@tauri.localhost/", is_dev, false);
            assert_nav_allowed("http://tauri.localhost@evil.com/", is_dev, false);
            assert_nav_allowed("http://user@localhost:1420/", is_dev, false);

            // Non-app schemes and external domains
            assert_nav_allowed("https://example.com/", is_dev, false);
            assert_nav_allowed("file:///C:/Windows/win.ini", is_dev, false);
            assert_nav_allowed("javascript:alert(1)", is_dev, false);
            assert_nav_allowed("data:text/html,<h1>x</h1>", is_dev, false);
            assert_nav_allowed("about:blank", is_dev, false);
        }
    }

    #[test]
    fn test_unconditional_browser_virtual_key_blocks_browser_keys_and_preserves_app_keys() {
        for vk in [
            VK_F3,
            VK_F5,
            VK_F7,
            VK_F12,
            VK_BROWSER_FORWARD,
            VK_BROWSER_REFRESH,
            VK_BROWSER_STOP,
            VK_BROWSER_SEARCH,
            VK_BROWSER_FAVORITES,
            VK_BROWSER_HOME,
        ] {
            assert!(is_unconditional_browser_virtual_key(vk));
        }

        // Preserve arrow keys (`Alt+Left`), digits (`Ctrl+1..6`), letters (`Ctrl+K`/`Ctrl+C`), Escape, Enter
        for vk in [0x0D, 0x1B, 0x25, 0x31, 0x36, 0x41, 0x43, 0x4B, 0x56, 0xA6] {
            assert!(!is_unconditional_browser_virtual_key(vk));
        }
    }
}
