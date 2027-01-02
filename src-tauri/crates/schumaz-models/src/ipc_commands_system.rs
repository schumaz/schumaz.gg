use crate::ipc_export::{CmdResult, define_ipc_commands};
use crate::{
    AppDistributionInfo, AppLocale, AppSettings, AutostartStatus, BootstrapStatus,
    CacheClearScope, DiagnosticSummary, FlashKeyPreference, HardwareAccelerationStatus,
    LocalCacheInfo, NavigationStatePatch, UpdateProbeResult,
};

define_ipc_commands! {
    /// Returns the current backend startup/prewarm bootstrap status.
    fn get_bootstrap_status() -> BootstrapStatus;

    /// Returns the runtime distribution mode (`isPortable`), current app version, and GitHub Releases URL.
    fn get_app_distribution_info() -> AppDistributionInfo;

    /// Evaluates the 24h cooldown and runs a lightweight `HEAD /releases/latest` probe
    /// so `latest.json` is only downloaded when a newer version actually exists.
    fn probe_for_app_update(manual: bool) -> UpdateProbeResult;

    /// Persists the current timestamp in `UserSettings.ini` after a full updater check completes.
    fn record_update_check_completed() -> Option<u64>;

    /// Returns the saved GPU hardware acceleration setting and whether it was active at startup.
    fn get_hardware_acceleration_status() -> HardwareAccelerationStatus;

    /// Saves the GPU hardware acceleration preference to `UserSettings.ini` for the next startup.
    fn set_hardware_acceleration(enabled: bool) -> CmdResult<HardwareAccelerationStatus>;

    /// Updates `[General]` (`bCloseToTray`) in `UserSettings.ini` without touching `[WindowSettings]`.
    fn set_close_to_tray(enabled: bool) -> CmdResult<AppSettings>;

    /// Returns the current OS startup launch state. Portable builds report `supported: false`.
    fn get_autostart_status() -> AutostartStatus;

    /// Enables or disables OS startup launch (`--autostart`) for installed builds.
    /// Rejected on portable builds so volatile paths (e.g. `Downloads`) are never registered.
    fn set_autostart_enabled(enabled: bool) -> CmdResult<AutostartStatus>;

    /// Returns the full unified `AppSettings` loaded from `%LOCALAPPDATA%\schumazgg\Config\UserSettings.ini`.
    fn get_app_settings() -> AppSettings;

    /// Updates `[ProfileAppearanceSettings]` (`ProfileBlurPercent`, `bWallpaperVisible`) in `UserSettings.ini`.
    fn update_profile_appearance(
        blur_percent: u32,
        wallpaper_visible: bool,
    ) -> CmdResult<AppSettings>;

    /// Applies a partial patch to `[NavigationState]` in `UserSettings.ini`.
    fn update_navigation_state(patch: NavigationStatePatch) -> CmdResult<AppSettings>;

    /// Replaces `[NavigationState]` (`FavoriteChampions`) with the normalized list of champion IDs
    /// (passing an empty list clears favorites and omits the key from `UserSettings.ini`).
    fn set_favorite_champions(champion_ids: Vec<i64>) -> CmdResult<AppSettings>;

    /// Marks the first-run language onboarding completed with `locale` and persists to `UserSettings.ini`.
    fn complete_language_onboarding(locale: AppLocale) -> CmdResult<AppSettings>;

    /// Marks the first-run Flash key onboarding completed with `flash_key` (`D` | `F`) and persists to `UserSettings.ini`.
    fn complete_flash_onboarding(flash_key: FlashKeyPreference) -> CmdResult<AppSettings>;

    /// Returns disk usage statistics for the local cache directory (`Cache/`).
    fn get_local_cache_info() -> CmdResult<LocalCacheInfo>;

    /// Deletes cached files under `Cache/` matching `scope`, invalidates matching backend L1 RAM caches,
    /// emits `CacheCleared`, and returns refreshed usage statistics.
    fn clear_local_cache(scope: CacheClearScope) -> CmdResult<LocalCacheInfo>;

    /// Builds a sanitized local diagnostic summary without exposing credentials, paths, or PII.
    fn get_diagnostic_summary() -> CmdResult<DiagnosticSummary>;

    /// Ensures `%LOCALAPPDATA%\schumazgg\Logs\` exists, flushes buffered logs, and opens it in Explorer
    /// directly from the Rust backend without expanding frontend Tauri capabilities.
    fn open_logs_folder() -> CmdResult<()>;

    /// Restarts the Tauri application so updated WebView2 GPU flags take effect.
    fn restart_app();
}
