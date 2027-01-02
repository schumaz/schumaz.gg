use std::fmt::Write;

use crate::models::FlashKeyPreference;

use super::{
    AppSettings, SEC_AUTOMATION, SEC_GENERAL, SEC_GRAPHICS, SEC_NAVIGATION, SEC_PROFILE_APPEARANCE,
    SEC_UPDATER, SEC_WINDOW, clamp_profile_blur, fmt_bool, format_aram_mode,
    format_favorite_champions,
};

pub fn serialize_user_settings_ini(s: &AppSettings) -> String {
    let mut out = String::with_capacity(1024);

    let _ = writeln!(out, "[{SEC_GENERAL}]");
    if let Some(lang) = s.general.language {
        let _ = writeln!(out, "Language={}", lang.as_str());
    } else {
        out.push_str("Language=\n");
    }
    let _ = writeln!(
        out,
        "bLanguageOnboardingCompleted={}",
        fmt_bool(s.general.language_onboarding_completed)
    );
    let _ = writeln!(
        out,
        "bFlashOnboardingCompleted={}",
        fmt_bool(s.general.flash_onboarding_completed)
    );
    let _ = writeln!(
        out,
        "bCloseToTray={}\n",
        fmt_bool(s.general.close_to_tray)
    );

    let _ = writeln!(out, "[{SEC_AUTOMATION}]");
    let _ = writeln!(
        out,
        "bAutoInjectRunes={}",
        fmt_bool(s.automation.auto_inject_runes)
    );
    let _ = writeln!(
        out,
        "bAutoInjectSpells={}",
        fmt_bool(s.automation.auto_inject_spells)
    );
    let _ = writeln!(
        out,
        "bAutoInjectItems={}",
        fmt_bool(s.automation.auto_inject_items)
    );
    let _ = writeln!(
        out,
        "FlashKey={}",
        match s.automation.flash_key {
            FlashKeyPreference::D => "D",
            FlashKeyPreference::F => "F",
        }
    );
    let _ = writeln!(
        out,
        "bPatch48hProtection={}",
        fmt_bool(s.automation.patch_48h_protection)
    );
    let _ = writeln!(
        out,
        "bAutoMarkDailyMissionsRead={}\n",
        fmt_bool(s.automation.auto_mark_daily_missions_read)
    );

    let _ = writeln!(out, "[{SEC_PROFILE_APPEARANCE}]");
    let _ = writeln!(
        out,
        "ProfileBlurPercent={}",
        clamp_profile_blur(s.profile_appearance.profile_blur_percent)
    );
    let _ = writeln!(
        out,
        "bWallpaperVisible={}\n",
        fmt_bool(s.profile_appearance.wallpaper_visible)
    );

    let _ = writeln!(out, "[{SEC_GRAPHICS}]");
    let _ = writeln!(
        out,
        "bHardwareAcceleration={}\n",
        fmt_bool(s.graphics.hardware_acceleration)
    );

    let _ = writeln!(out, "[{SEC_WINDOW}]");
    let _ = writeln!(
        out,
        "WindowWidth={}",
        s.window.window_width.round() as i64
    );
    let _ = writeln!(
        out,
        "WindowHeight={}",
        s.window.window_height.round() as i64
    );
    match s.window.window_x {
        Some(x) => {
            let _ = writeln!(out, "WindowX={}", x.round() as i64);
        }
        None => out.push_str("WindowX=\n"),
    }
    match s.window.window_y {
        Some(y) => {
            let _ = writeln!(out, "WindowY={}", y.round() as i64);
        }
        None => out.push_str("WindowY=\n"),
    }
    let _ = writeln!(
        out,
        "bWindowMaximized={}",
        fmt_bool(s.window.window_maximized)
    );
    match s.window.window_monitor.as_deref().map(str::trim) {
        Some(monitor) if !monitor.is_empty() => {
            let _ = writeln!(out, "WindowMonitor={monitor}\n");
        }
        _ => out.push_str("WindowMonitor=\n\n"),
    }

    let _ = writeln!(out, "[{SEC_NAVIGATION}]");
    match s.navigation.saved_aram_mode {
        Some(m) => {
            let _ = writeln!(out, "SavedAramMode={}", format_aram_mode(m));
        }
        None => out.push_str("SavedAramMode=\n"),
    }
    let _ = writeln!(
        out,
        "ProfileMatchModeFilter={}",
        s.navigation.profile_match_mode_filter
    );
    match &s.navigation.aram_mayhem_last_champion {
        Some(c) => {
            let _ = writeln!(out, "AramMayhemLastChampion={c}");
        }
        None => out.push_str("AramMayhemLastChampion=\n"),
    }
    let _ = writeln!(
        out,
        "RankedFilterRegion={}",
        s.navigation.ranked_filter_region
    );
    let _ = writeln!(out, "RankedFilterTier={}", s.navigation.ranked_filter_tier);
    let _ = writeln!(out, "RankedFilterLane={}", s.navigation.ranked_filter_lane);
    match &s.navigation.ranked_filter_patch {
        Some(p) => {
            let _ = writeln!(out, "RankedFilterPatch={p}");
        }
        None => out.push_str("RankedFilterPatch=\n"),
    }
    let _ = writeln!(
        out,
        "RankedChampionTierFilter={}",
        s.navigation.ranked_champion_tier_filter
    );
    match &s.navigation.arena_filter_patch {
        Some(p) => {
            let _ = writeln!(out, "ArenaFilterPatch={p}");
        }
        None => out.push_str("ArenaFilterPatch=\n"),
    }
    let _ = writeln!(
        out,
        "ArenaChampionTierFilter={}",
        s.navigation.arena_champion_tier_filter
    );
    match s.navigation.last_summoner_id {
        Some(id) => {
            let _ = writeln!(out, "LastSummonerId={id}");
        }
        None => out.push_str("LastSummonerId=\n"),
    }
    if let Some(csv) = format_favorite_champions(&s.navigation.favorite_champions) {
        let _ = writeln!(out, "FavoriteChampions={csv}");
    }
    out.push('\n');

    let _ = writeln!(out, "[{SEC_UPDATER}]");
    match s.updater.last_check_epoch_secs {
        Some(ts) if ts > 0 => {
            let _ = writeln!(out, "LastUpdateCheckEpochSecs={ts}");
        }
        _ => out.push_str("LastUpdateCheckEpochSecs=\n"),
    }

    out
}
