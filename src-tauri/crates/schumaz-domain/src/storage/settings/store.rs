use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock, RwLock};

use super::super::paths::atomic_write;
use super::ini_parser::parse_user_settings_ini;
use super::ini_serializer::serialize_user_settings_ini;
use super::{
    AppSettings, NavigationState, NavigationStatePatch, WindowSettings, clamp_profile_blur,
    normalize_favorite_champions, validate_champion_tier_filter, validate_ranked_lane,
};
use crate::models::{AppLocale, UserPreferences};

pub fn load_user_settings(ini_path: &Path) -> AppSettings {
    if let Ok(raw) = fs::read_to_string(ini_path) {
        return parse_user_settings_ini(&raw);
    }
    AppSettings::default()
}

pub fn save_user_settings_to_path(path: &Path, settings: &AppSettings) -> Result<(), String> {
    let serialized = serialize_user_settings_ini(settings);
    atomic_write(path, serialized.as_bytes())
}

pub fn apply_navigation_patch(nav: &mut NavigationState, patch: NavigationStatePatch) {
    if let Some(mode) = patch.saved_aram_mode {
        nav.saved_aram_mode = Some(mode);
    }
    if let Some(mode_filter) = patch.profile_match_mode_filter {
        let trimmed = mode_filter.trim();
        nav.profile_match_mode_filter = if trimmed.is_empty() {
            "all".to_string()
        } else {
            trimmed.to_string()
        };
    }
    if let Some(champ) = patch.aram_mayhem_last_champion {
        let trimmed = champ.trim().to_ascii_lowercase();
        nav.aram_mayhem_last_champion = (!trimmed.is_empty()).then_some(trimmed);
    }
    if let Some(region) = patch.ranked_filter_region {
        let trimmed = region.trim();
        if !trimmed.is_empty() {
            nav.ranked_filter_region = trimmed.to_string();
        }
    }
    if let Some(tier) = patch.ranked_filter_tier {
        let trimmed = tier.trim();
        if !trimmed.is_empty() {
            nav.ranked_filter_tier = trimmed.to_string();
        }
    }
    if let Some(lane) = patch.ranked_filter_lane {
        nav.ranked_filter_lane = validate_ranked_lane(&lane);
    }
    if let Some(p) = patch.ranked_filter_patch {
        let trimmed = p.trim();
        nav.ranked_filter_patch = (!trimmed.is_empty()).then(|| trimmed.to_string());
    }
    if let Some(ct) = patch.ranked_champion_tier_filter {
        nav.ranked_champion_tier_filter = validate_champion_tier_filter(&ct);
    }
    if let Some(p) = patch.arena_filter_patch {
        let trimmed = p.trim();
        nav.arena_filter_patch = (!trimmed.is_empty()).then(|| trimmed.to_string());
    }
    if let Some(ct) = patch.arena_champion_tier_filter {
        nav.arena_champion_tier_filter = validate_champion_tier_filter(&ct);
    }
    if let Some(id) = patch.last_summoner_id
        && id > 0
    {
        nav.last_summoner_id = Some(id);
    }
}

#[derive(Default)]
struct SettingsStore {
    settings: AppSettings,
    ini_path: Option<PathBuf>,
}

static SETTINGS_STORE: OnceLock<RwLock<SettingsStore>> = OnceLock::new();
static SETTINGS_DISK_LOCK: OnceLock<Mutex<()>> = OnceLock::new();

fn settings_lock() -> &'static RwLock<SettingsStore> {
    SETTINGS_STORE.get_or_init(|| RwLock::new(SettingsStore::default()))
}

fn settings_disk_lock() -> &'static Mutex<()> {
    SETTINGS_DISK_LOCK.get_or_init(|| Mutex::new(()))
}

fn persist_latest_settings_with<F>(
    store: &RwLock<SettingsStore>,
    disk_lock: &Mutex<()>,
    write_fn: F,
) -> Result<(), String>
where
    F: FnOnce(&Path, &AppSettings) -> Result<(), String>,
{
    let _disk_guard = disk_lock
        .lock()
        .map_err(|_| "Settings disk lock poisoned".to_string())?;

    let snapshot = {
        let guard = store
            .read()
            .map_err(|_| "Settings lock poisoned".to_string())?;
        guard
            .ini_path
            .clone()
            .map(|path| (path, guard.settings.clone()))
    };

    if let Some((path, latest)) = snapshot {
        write_fn(&path, &latest)?;
    }

    Ok(())
}

pub fn init_global_settings(ini_path: PathBuf, mut settings: AppSettings) {
    if let Some(lang) = settings.general.language {
        settings.automation.language = lang;
    }
    settings.navigation.favorite_champions =
        normalize_favorite_champions(settings.navigation.favorite_champions);
    if let Ok(mut guard) = settings_lock().write() {
        guard.ini_path = Some(ini_path);
        guard.settings = settings;
    }
}

pub fn get_global_settings() -> AppSettings {
    settings_lock()
        .read()
        .map(|g| g.settings.clone())
        .unwrap_or_default()
}

/// Returns the active backend locale (`pt_BR` | `en_US`) from the unified `SettingsStore`.
pub fn get_active_locale() -> AppLocale {
    settings_lock()
        .read()
        .map(|g| {
            g.settings
                .general
                .language
                .unwrap_or(g.settings.automation.language)
        })
        .unwrap_or_default()
}

/// Updates the active backend locale (`pt_BR` | `en_US`) in the unified `SettingsStore` without disk I/O.
pub fn set_active_locale(locale: AppLocale) {
    if let Ok(mut guard) = settings_lock().write() {
        guard.settings.automation.language = locale;
        if guard.settings.general.language.is_some() {
            guard.settings.general.language = Some(locale);
        }
    }
}

/// Retrieves a clone of the current user automation/injector preferences from the unified `SettingsStore`.
pub fn get_user_preferences() -> UserPreferences {
    settings_lock()
        .read()
        .map(|g| g.settings.automation.clone())
        .unwrap_or_default()
}

/// Updates user preferences in the unified `SettingsStore` without disk I/O.
pub fn set_user_preferences(prefs: UserPreferences) {
    if let Ok(mut guard) = settings_lock().write() {
        if guard.settings.general.language.is_some() {
            guard.settings.general.language = Some(prefs.language);
        }
        guard.settings.automation = prefs;
    }
}

fn update_global_settings_in<F, W>(
    store: &RwLock<SettingsStore>,
    disk_lock: &Mutex<()>,
    mutator: F,
    write_fn: W,
) -> Result<AppSettings, String>
where
    F: FnOnce(&mut AppSettings),
    W: FnOnce(&Path, &AppSettings) -> Result<(), String>,
{
    let (updated, should_persist) = {
        let mut guard = store
            .write()
            .map_err(|_| "Settings lock poisoned".to_string())?;
        let previous = guard.ini_path.is_some().then(|| guard.settings.clone());
        mutator(&mut guard.settings);
        let changed = previous.is_some_and(|prev| guard.settings != prev);
        (guard.settings.clone(), changed)
    };

    if should_persist {
        persist_latest_settings_with(store, disk_lock, write_fn)?;
    }

    Ok(updated)
}

pub fn update_global_settings<F>(mutator: F) -> Result<AppSettings, String>
where
    F: FnOnce(&mut AppSettings),
{
    update_global_settings_in(
        settings_lock(),
        settings_disk_lock(),
        mutator,
        save_user_settings_to_path,
    )
}

/// Updates `bCloseToTray` in `[GeneralSettings]` and persists to `UserSettings.ini`.
pub fn update_close_to_tray_setting(enabled: bool) -> Result<AppSettings, String> {
    update_global_settings(|s| {
        s.general.close_to_tray = enabled;
    })
}

/// Updates `[ProfileAppearanceSettings]` in global settings and `UserSettings.ini`.
pub fn update_profile_appearance_settings(
    blur_percent: u32,
    wallpaper_visible: bool,
) -> Result<AppSettings, String> {
    update_global_settings(|s| {
        s.profile_appearance.profile_blur_percent = clamp_profile_blur(blur_percent);
        s.profile_appearance.wallpaper_visible = wallpaper_visible;
    })
}

/// Applies a partial `[NavigationState]` patch in global settings and `UserSettings.ini`.
pub fn update_navigation_settings(patch: NavigationStatePatch) -> Result<AppSettings, String> {
    update_global_settings(|s| {
        apply_navigation_patch(&mut s.navigation, patch);
    })
}

/// Replaces `favorite_champions` in `[NavigationState]` with normalized (valid, sorted, unique)
/// champion IDs and persists to `UserSettings.ini` (passing an empty list clears and omits the key).
pub fn update_favorite_champions_setting(
    champion_ids: Vec<i64>,
) -> Result<AppSettings, String> {
    let normalized = normalize_favorite_champions(champion_ids);
    update_global_settings(|s| {
        s.navigation.favorite_champions = normalized;
    })
}

/// Returns the persisted Unix timestamp (seconds) of the last completed update check, if any.
pub fn get_last_update_check_epoch_secs() -> Option<u64> {
    settings_lock()
        .read()
        .ok()
        .and_then(|g| g.settings.updater.last_check_epoch_secs)
}

/// Records the Unix timestamp (seconds) of a completed update check in `UserSettings.ini`.
pub fn record_last_update_check_epoch_secs(epoch_secs: u64) -> Result<AppSettings, String> {
    let normalized = (epoch_secs > 0).then_some(epoch_secs);
    update_global_settings(|s| {
        s.updater.last_check_epoch_secs = normalized;
    })
}

fn round_opt_coord(val: Option<f64>) -> Option<i64> {
    val.filter(|v| v.is_finite()).map(|v| v.round() as i64)
}

fn normalized_monitor(monitor: &Option<String>) -> Option<&str> {
    monitor
        .as_deref()
        .map(str::trim)
        .filter(|name| !name.is_empty())
}

/// Returns `true` when two `WindowSettings` values serialize identically in `UserSettings.ini`.
pub fn window_settings_serialized_eq(a: &WindowSettings, b: &WindowSettings) -> bool {
    (a.window_width.round() as i64) == (b.window_width.round() as i64)
        && (a.window_height.round() as i64) == (b.window_height.round() as i64)
        && round_opt_coord(a.window_x) == round_opt_coord(b.window_x)
        && round_opt_coord(a.window_y) == round_opt_coord(b.window_y)
        && a.window_maximized == b.window_maximized
        && normalized_monitor(&a.window_monitor) == normalized_monitor(&b.window_monitor)
}

fn update_window_settings_if_changed_in<W>(
    store: &RwLock<SettingsStore>,
    disk_lock: &Mutex<()>,
    window: WindowSettings,
    write_fn: W,
) -> Result<bool, String>
where
    W: FnOnce(&Path, &AppSettings) -> Result<(), String>,
{
    let has_path = {
        let mut guard = store
            .write()
            .map_err(|_| "Settings lock poisoned".to_string())?;
        if window_settings_serialized_eq(&guard.settings.window, &window) {
            return Ok(false);
        }
        guard.settings.window = window;
        guard.ini_path.is_some()
    };

    if has_path {
        persist_latest_settings_with(store, disk_lock, write_fn)?;
    }

    Ok(true)
}

/// Persists `[WindowSettings]` to `UserSettings.ini` only when its serialized representation changed.
pub fn update_window_settings_if_changed(window: WindowSettings) -> Result<bool, String> {
    update_window_settings_if_changed_in(
        settings_lock(),
        settings_disk_lock(),
        window,
        save_user_settings_to_path,
    )
}

#[cfg(test)]
#[path = "store_tests.rs"]
mod tests;
