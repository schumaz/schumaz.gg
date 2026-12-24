use crate::models::{
    AppLocale, QUEUE_ARENA, QUEUE_ARENA_1710, QUEUE_ARENA_1740, QUEUE_ARENA_1750, QUEUE_CLASH,
    QUEUE_QUICKPLAY, QUEUE_SWIFTPLAY, is_arena_game_mode,
};

fn swiftplay_label(locale: AppLocale) -> String {
    match locale {
        AppLocale::PtBr => "Jogo Rápido",
        AppLocale::EnUs => "Swiftplay",
    }
    .to_string()
}

/// Maps LCU `queueId` and `gameMode` to normalized filter key and localized mode label.
pub fn map_queue_mode_for_locale(
    queue_id: i32,
    game_mode: &str,
    locale: AppLocale,
) -> (String, String) {
    match queue_id {
        420 => ("ranked_solo".to_string(), "Solo/Duo".to_string()),
        440 => ("ranked_flex".to_string(), "Flex".to_string()),
        QUEUE_SWIFTPLAY => ("swiftplay".to_string(), swiftplay_label(locale)),
        QUEUE_CLASH => ("clash".to_string(), "Clash".to_string()),
        400 | 430 | QUEUE_QUICKPLAY => ("normal".to_string(), "Normal".to_string()),
        450 => ("aram".to_string(), "ARAM".to_string()),
        2400 => ("aram_mayhem".to_string(), "ARAM Mayhem".to_string()),
        QUEUE_ARENA | QUEUE_ARENA_1710 | QUEUE_ARENA_1740 | QUEUE_ARENA_1750 => {
            ("arena".to_string(), "Arena".to_string())
        }
        900 | 1010 | 1900 => ("urf".to_string(), "URF".to_string()),
        1300 => (
            "nexus_blitz".to_string(),
            match locale {
                AppLocale::PtBr => "Blitz do Nexus",
                AppLocale::EnUs => "Nexus Blitz",
            }
            .to_string(),
        ),
        1400 => (
            "ultbook".to_string(),
            match locale {
                AppLocale::PtBr => "Livro Supremo",
                AppLocale::EnUs => "Ultimate Spellbook",
            }
            .to_string(),
        ),
        830..=890 => (
            "coop_vs_ai".to_string(),
            match locale {
                AppLocale::PtBr => "Co-op vs IA",
                AppLocale::EnUs => "Co-op vs AI",
            }
            .to_string(),
        ),
        _ => {
            let mode_upper = game_mode.trim().to_ascii_uppercase();
            if mode_upper.contains("MAYHEM") || mode_upper == "KIWI" {
                ("aram_mayhem".to_string(), "ARAM Mayhem".to_string())
            } else if mode_upper == "ARAM" {
                ("aram".to_string(), "ARAM".to_string())
            } else if is_arena_game_mode(&mode_upper) {
                ("arena".to_string(), "Arena".to_string())
            } else if mode_upper.contains("URF") {
                ("urf".to_string(), "URF".to_string())
            } else if mode_upper == "SWIFTPLAY" {
                ("swiftplay".to_string(), swiftplay_label(locale))
            } else if mode_upper == "CLASH" {
                ("clash".to_string(), "Clash".to_string())
            } else if mode_upper == "CLASSIC" {
                ("normal".to_string(), "Normal".to_string())
            } else if mode_upper.is_empty() {
                (
                    "other".to_string(),
                    match locale {
                        AppLocale::PtBr => "Outro",
                        AppLocale::EnUs => "Other",
                    }
                    .to_string(),
                )
            } else {
                (mode_upper.to_ascii_lowercase(), mode_upper)
            }
        }
    }
}

/// Maps LCU `queueId` and `gameMode` to normalized filter key and localized PT-BR mode label.
pub fn map_queue_mode(queue_id: i32, game_mode: &str) -> (String, String) {
    map_queue_mode_for_locale(queue_id, game_mode, AppLocale::PtBr)
}

/// Re-localizes a cached match mode label from its stored `queue_id` and normalized `game_mode_key`.
pub fn relocalize_queue_mode_label(
    queue_id: i32,
    game_mode_key: &str,
    locale: AppLocale,
) -> String {
    let (queue_known_key, by_queue_label) = map_queue_mode_for_locale(queue_id, "", locale);
    if queue_known_key != "other" {
        return by_queue_label;
    }

    match game_mode_key.trim().to_ascii_lowercase().as_str() {
        "ranked_solo" => map_queue_mode_for_locale(420, "", locale).1,
        "ranked_flex" => map_queue_mode_for_locale(440, "", locale).1,
        "swiftplay" => map_queue_mode_for_locale(QUEUE_SWIFTPLAY, "", locale).1,
        "clash" => map_queue_mode_for_locale(QUEUE_CLASH, "", locale).1,
        "normal" => map_queue_mode_for_locale(400, "", locale).1,
        "aram" => map_queue_mode_for_locale(450, "", locale).1,
        "aram_mayhem" => map_queue_mode_for_locale(2400, "", locale).1,
        "arena" => map_queue_mode_for_locale(QUEUE_ARENA, "", locale).1,
        "urf" => map_queue_mode_for_locale(900, "", locale).1,
        "nexus_blitz" => map_queue_mode_for_locale(1300, "", locale).1,
        "ultbook" => map_queue_mode_for_locale(1400, "", locale).1,
        "coop_vs_ai" => map_queue_mode_for_locale(830, "", locale).1,
        "other" | "" => by_queue_label,
        other => map_queue_mode_for_locale(queue_id, other, locale).1,
    }
}

fn normalize_direct_position(raw: &str) -> Option<&'static str> {
    match raw.trim().to_ascii_uppercase().as_str() {
        "TOP" => Some("top"),
        "JUNGLE" => Some("jungle"),
        "MIDDLE" | "MID" => Some("mid"),
        "BOTTOM" | "BOT" | "ADC" | "CARRY" => Some("adc"),
        "UTILITY" | "SUPPORT" | "SUP" => Some("support"),
        _ => None,
    }
}

/// Extracts a normalized Summoner's Rift lane (`"top"`, `"jungle"`, `"mid"`, `"adc"`, `"support"`, or `""`)
/// from LCU participant position/timeline metadata. Returns `""` for non-lane modes (`aram`, `aram_mayhem`, `arena`).
pub fn extract_match_lane(participant: &serde_json::Value, game_mode_key: &str) -> String {
    if matches!(game_mode_key, "aram" | "aram_mayhem" | "arena") {
        return String::new();
    }

    let stats = participant.get("stats").unwrap_or(&serde_json::Value::Null);
    for candidate in [
        participant.get("teamPosition").and_then(|v| v.as_str()),
        participant.get("individualPosition").and_then(|v| v.as_str()),
        stats.get("teamPosition").and_then(|v| v.as_str()),
        stats.get("individualPosition").and_then(|v| v.as_str()),
    ]
    .into_iter()
    .flatten()
    {
        if let Some(norm) = normalize_direct_position(candidate) {
            return norm.to_string();
        }
    }

    let timeline = participant.get("timeline");
    let raw_lane = timeline
        .and_then(|t| t.get("lane"))
        .and_then(|v| v.as_str())
        .or_else(|| participant.get("lane").and_then(|v| v.as_str()))
        .unwrap_or("")
        .trim()
        .to_ascii_uppercase();
    let raw_role = timeline
        .and_then(|t| t.get("role"))
        .and_then(|v| v.as_str())
        .or_else(|| participant.get("role").and_then(|v| v.as_str()))
        .unwrap_or("")
        .trim()
        .to_ascii_uppercase();

    match raw_lane.as_str() {
        "TOP" => "top",
        "JUNGLE" => "jungle",
        "MIDDLE" | "MID" => "mid",
        "UTILITY" | "SUPPORT" => "support",
        "BOTTOM" | "BOT" => {
            if matches!(raw_role.as_str(), "DUO_SUPPORT" | "SUPPORT") {
                "support"
            } else {
                "adc"
            }
        }
        _ => match raw_role.as_str() {
            "DUO_SUPPORT" | "SUPPORT" => "support",
            "DUO_CARRY" | "CARRY" => "adc",
            _ => "",
        },
    }
    .to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_queue_mode_localization_for_en_us() {
        assert_eq!(
            map_queue_mode_for_locale(1400, "", AppLocale::EnUs).1,
            "Ultimate Spellbook"
        );
        assert_eq!(
            map_queue_mode_for_locale(1300, "", AppLocale::EnUs).1,
            "Nexus Blitz"
        );
        assert_eq!(
            map_queue_mode_for_locale(QUEUE_SWIFTPLAY, "", AppLocale::PtBr),
            ("swiftplay".to_string(), "Jogo Rápido".to_string())
        );
        assert_eq!(
            map_queue_mode_for_locale(QUEUE_SWIFTPLAY, "", AppLocale::EnUs),
            ("swiftplay".to_string(), "Swiftplay".to_string())
        );
        assert_eq!(
            map_queue_mode_for_locale(QUEUE_CLASH, "", AppLocale::PtBr),
            ("clash".to_string(), "Clash".to_string())
        );
        assert_eq!(
            map_queue_mode_for_locale(0, "SWIFTPLAY", AppLocale::EnUs),
            ("swiftplay".to_string(), "Swiftplay".to_string())
        );
        assert_eq!(
            map_queue_mode_for_locale(0, "CLASH", AppLocale::EnUs),
            ("clash".to_string(), "Clash".to_string())
        );
        for arena_id in [
            QUEUE_ARENA,
            QUEUE_ARENA_1710,
            QUEUE_ARENA_1740,
            QUEUE_ARENA_1750,
        ] {
            assert_eq!(
                map_queue_mode_for_locale(arena_id, "", AppLocale::EnUs),
                ("arena".to_string(), "Arena".to_string())
            );
        }
        for arena_mode in ["CHERRY", "ARENA", "TGR", "ARENA_3X6"] {
            assert_eq!(
                map_queue_mode_for_locale(1799, arena_mode, AppLocale::PtBr),
                ("arena".to_string(), "Arena".to_string())
            );
        }
    }

    #[test]
    fn test_relocalize_queue_mode_label_preserves_localized_labels_without_uppercase_other() {
        assert_eq!(
            relocalize_queue_mode_label(0, "other", AppLocale::PtBr),
            "Outro"
        );
        assert_eq!(
            relocalize_queue_mode_label(0, "other", AppLocale::EnUs),
            "Other"
        );
        assert_eq!(
            relocalize_queue_mode_label(0, "normal", AppLocale::EnUs),
            "Normal"
        );
        assert_eq!(
            relocalize_queue_mode_label(0, "swiftplay", AppLocale::PtBr),
            "Jogo Rápido"
        );
        assert_eq!(
            relocalize_queue_mode_label(0, "ultbook", AppLocale::PtBr),
            "Livro Supremo"
        );
        assert_eq!(
            relocalize_queue_mode_label(0, "ultbook", AppLocale::EnUs),
            "Ultimate Spellbook"
        );
        assert_eq!(
            relocalize_queue_mode_label(420, "", AppLocale::EnUs),
            "Solo/Duo"
        );
        assert_eq!(
            relocalize_queue_mode_label(0, "oneforall", AppLocale::EnUs),
            "ONEFORALL"
        );
    }
}
