use crate::models::{AppLocale, RankedQueueStats};

/// Translates LCU ranked tier keys to localized labels for `locale`.
pub fn translate_ranked_tier_for_locale(tier: &str, locale: AppLocale) -> String {
    match locale {
        AppLocale::PtBr => match tier.trim().to_ascii_uppercase().as_str() {
            "IRON" => "Ferro",
            "BRONZE" => "Bronze",
            "SILVER" => "Prata",
            "GOLD" => "Ouro",
            "PLATINUM" => "Platina",
            "EMERALD" => "Esmeralda",
            "DIAMOND" => "Diamante",
            "MASTER" => "Mestre",
            "GRANDMASTER" => "Grão-Mestre",
            "CHALLENGER" => "Desafiante",
            _ => "Sem Ranque",
        },
        AppLocale::EnUs => match tier.trim().to_ascii_uppercase().as_str() {
            "IRON" => "Iron",
            "BRONZE" => "Bronze",
            "SILVER" => "Silver",
            "GOLD" => "Gold",
            "PLATINUM" => "Platinum",
            "EMERALD" => "Emerald",
            "DIAMOND" => "Diamond",
            "MASTER" => "Master",
            "GRANDMASTER" => "Grandmaster",
            "CHALLENGER" => "Challenger",
            _ => "Unranked",
        },
    }
    .to_string()
}

/// Translates LCU ranked tier keys to localized PT-BR labels.
pub fn translate_ranked_tier(tier: &str) -> String {
    translate_ranked_tier_for_locale(tier, AppLocale::PtBr)
}

/// Normalizes an optional ranked/challenge tier (`""`, `"NONE"`, `"NA"`, `"UNRANKED"` -> `""`).
pub fn normalize_optional_ranked_tier(raw: &str) -> String {
    let upper = raw.trim().to_ascii_uppercase();
    if upper.is_empty() || upper == "NONE" || upper == "NA" || upper == "UNRANKED" {
        String::new()
    } else {
        upper
    }
}

/// Translates an optional ranked/challenge tier to a localized label, returning `""` when absent.
pub fn translate_optional_ranked_tier_for_locale(tier: &str, locale: AppLocale) -> String {
    let normalized = normalize_optional_ranked_tier(tier);
    if normalized.is_empty() {
        String::new()
    } else {
        translate_ranked_tier_for_locale(&normalized, locale)
    }
}

fn normalize_division_for_tier(tier: &str, raw_division: Option<&str>) -> String {
    if tier.is_empty()
        || tier == "UNRANKED"
        || matches!(tier, "MASTER" | "GRANDMASTER" | "CHALLENGER")
    {
        return String::new();
    }
    raw_division
        .map(str::trim)
        .filter(|d| !d.is_empty() && !d.eq_ignore_ascii_case("NA") && !d.eq_ignore_ascii_case("NONE"))
        .unwrap_or("")
        .to_string()
}

fn parse_single_ranked_entry(
    queue_type: &str,
    queue_label: &str,
    entry: Option<&serde_json::Value>,
    locale: AppLocale,
) -> RankedQueueStats {
    let Some(val) = entry else {
        return RankedQueueStats {
            queue_type: queue_type.to_string(),
            queue_label: queue_label.to_string(),
            tier: "UNRANKED".to_string(),
            tier_label: translate_ranked_tier_for_locale("UNRANKED", locale),
            ..Default::default()
        };
    };

    let normalized_tier = val
        .get("tier")
        .and_then(|v| v.as_str())
        .map(normalize_optional_ranked_tier)
        .unwrap_or_default();
    let tier = if normalized_tier.is_empty() {
        "UNRANKED".to_string()
    } else {
        normalized_tier
    };
    let division = normalize_division_for_tier(&tier, val.get("division").and_then(|v| v.as_str()));

    let highest_tier = val
        .get("highestTier")
        .and_then(|v| v.as_str())
        .map(normalize_optional_ranked_tier)
        .unwrap_or_default();
    let highest_tier_label = translate_optional_ranked_tier_for_locale(&highest_tier, locale);
    let highest_division = normalize_division_for_tier(
        &highest_tier,
        val.get("highestDivision").and_then(|v| v.as_str()),
    );

    let prev_end_tier = val
        .get("previousSeasonEndTier")
        .and_then(|v| v.as_str())
        .map(normalize_optional_ranked_tier)
        .unwrap_or_default();
    let (previous_season_tier, previous_season_division) = if !prev_end_tier.is_empty() {
        let div = normalize_division_for_tier(
            &prev_end_tier,
            val.get("previousSeasonEndDivision").and_then(|v| v.as_str()),
        );
        (prev_end_tier, div)
    } else {
        let prev_peak = val
            .get("previousSeasonHighestTier")
            .and_then(|v| v.as_str())
            .map(normalize_optional_ranked_tier)
            .unwrap_or_default();
        let div = normalize_division_for_tier(
            &prev_peak,
            val.get("previousSeasonHighestDivision")
                .and_then(|v| v.as_str()),
        );
        (prev_peak, div)
    };
    let previous_season_tier_label =
        translate_optional_ranked_tier_for_locale(&previous_season_tier, locale);

    let provisional_games_remaining = val
        .get("provisionalGamesRemaining")
        .and_then(|v| v.as_i64())
        .unwrap_or(0)
        .max(0) as i32;
    let is_provisional = val
        .get("isProvisional")
        .and_then(|v| v.as_bool())
        .unwrap_or(provisional_games_remaining > 0);

    RankedQueueStats {
        queue_type: queue_type.to_string(),
        queue_label: queue_label.to_string(),
        tier_label: translate_ranked_tier_for_locale(&tier, locale),
        tier,
        division,
        league_points: val
            .get("leaguePoints")
            .and_then(|v| v.as_i64())
            .unwrap_or(0) as i32,
        wins: val.get("wins").and_then(|v| v.as_i64()).unwrap_or(0) as i32,
        losses: val.get("losses").and_then(|v| v.as_i64()).unwrap_or(0) as i32,
        highest_tier,
        highest_tier_label,
        highest_division,
        previous_season_tier,
        previous_season_tier_label,
        previous_season_division,
        is_provisional,
        provisional_games_remaining,
    }
}

/// Parses `/lol-ranked/v1/current-ranked-stats` for `locale`.
pub fn parse_ranked_stats_for_locale(
    ranked_json: &serde_json::Value,
    locale: AppLocale,
) -> Vec<RankedQueueStats> {
    let find_queue = |target_type: &str| -> Option<&serde_json::Value> {
        if let Some(queues) = ranked_json.get("queues").and_then(|q| q.as_array())
            && let Some(found) = queues.iter().find(|item| {
                item.get("queueType")
                    .and_then(|t| t.as_str())
                    .is_some_and(|t| t == target_type)
            })
        {
            return Some(found);
        }
        ranked_json
            .get("queueMap")
            .and_then(|qm| qm.get(target_type))
    };

    vec![
        parse_single_ranked_entry(
            "RANKED_SOLO_5x5",
            "Solo/Duo",
            find_queue("RANKED_SOLO_5x5"),
            locale,
        ),
        parse_single_ranked_entry(
            "RANKED_FLEX_SR",
            "Flex",
            find_queue("RANKED_FLEX_SR"),
            locale,
        ),
    ]
}

/// Parses `/lol-ranked/v1/current-ranked-stats` supporting both `queues` array and `queueMap` object.
pub fn parse_ranked_stats(ranked_json: &serde_json::Value) -> Vec<RankedQueueStats> {
    parse_ranked_stats_for_locale(ranked_json, AppLocale::PtBr)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_ranked_stats_handles_queues_and_unranked() {
        let raw = serde_json::json!({
            "queues": [
                {
                    "queueType": "RANKED_SOLO_5x5",
                    "tier": "EMERALD",
                    "division": "II",
                    "leaguePoints": 67,
                    "wins": 50,
                    "losses": 40
                },
                {
                    "queueType": "RANKED_FLEX_SR",
                    "tier": "NONE",
                    "division": "NA",
                    "leaguePoints": 0,
                    "wins": 0,
                    "losses": 0
                }
            ]
        });

        let stats = parse_ranked_stats(&raw);
        assert_eq!(stats.len(), 2);
        assert_eq!(stats[0].queue_label, "Solo/Duo");
        assert_eq!(stats[0].tier_label, "Esmeralda");
        assert_eq!(stats[0].division, "II");
        assert_eq!(stats[0].league_points, 67);
        assert_eq!(stats[1].queue_label, "Flex");
        assert_eq!(stats[1].tier, "UNRANKED");
        assert_eq!(stats[1].tier_label, "Sem Ranque");
    }

    #[test]
    fn test_ranked_tier_localization_for_en_us() {
        assert_eq!(
            translate_ranked_tier_for_locale("EMERALD", AppLocale::EnUs),
            "Emerald"
        );
        assert_eq!(
            translate_ranked_tier_for_locale("NONE", AppLocale::EnUs),
            "Unranked"
        );
    }

    #[test]
    fn test_parse_ranked_stats_peak_previous_season_provisionals_and_relocalization() {
        let raw = serde_json::json!({
            "queueMap": {
                "RANKED_SOLO_5x5": {
                    "tier": "DIAMOND",
                    "division": "II",
                    "leaguePoints": 42,
                    "wins": 30,
                    "losses": 22,
                    "highestTier": "MASTER",
                    "highestDivision": "I",
                    "previousSeasonEndTier": "EMERALD",
                    "previousSeasonEndDivision": "I",
                    "previousSeasonHighestTier": "DIAMOND",
                    "previousSeasonHighestDivision": "IV",
                    "isProvisional": false,
                    "provisionalGamesRemaining": 0
                },
                "RANKED_FLEX_SR": {
                    "tier": "NONE",
                    "division": "NA",
                    "leaguePoints": 0,
                    "wins": 2,
                    "losses": 1,
                    "highestTier": "GOLD",
                    "highestDivision": "III",
                    "previousSeasonEndTier": "NONE",
                    "previousSeasonHighestTier": "PLATINUM",
                    "previousSeasonHighestDivision": "II",
                    "provisionalGamesRemaining": 2
                }
            }
        });

        let pt = parse_ranked_stats_for_locale(&raw, AppLocale::PtBr);
        assert_eq!(pt[0].highest_tier, "MASTER");
        assert_eq!(pt[0].highest_tier_label, "Mestre");
        assert_eq!(pt[0].highest_division, "");
        assert_eq!(pt[0].previous_season_tier, "EMERALD");
        assert_eq!(pt[0].previous_season_tier_label, "Esmeralda");
        assert_eq!(pt[0].previous_season_division, "I");
        assert!(!pt[0].is_provisional);
        assert_eq!(pt[0].provisional_games_remaining, 0);

        assert_eq!(pt[1].tier, "UNRANKED");
        assert_eq!(pt[1].highest_tier, "GOLD");
        assert_eq!(pt[1].highest_tier_label, "Ouro");
        assert_eq!(pt[1].highest_division, "III");
        assert_eq!(pt[1].previous_season_tier, "PLATINUM");
        assert_eq!(pt[1].previous_season_tier_label, "Platina");
        assert_eq!(pt[1].previous_season_division, "II");
        assert!(pt[1].is_provisional);
        assert_eq!(pt[1].provisional_games_remaining, 2);

        let en = parse_ranked_stats_for_locale(&raw, AppLocale::EnUs);
        assert_eq!(en[0].tier_label, "Diamond");
        assert_eq!(en[0].highest_tier_label, "Master");
        assert_eq!(en[0].previous_season_tier_label, "Emerald");
        assert_eq!(en[1].highest_tier_label, "Gold");
        assert_eq!(en[1].previous_season_tier_label, "Platinum");
        assert_eq!(
            translate_optional_ranked_tier_for_locale("NONE", AppLocale::EnUs),
            ""
        );
        assert_eq!(
            translate_optional_ranked_tier_for_locale("GRANDMASTER", AppLocale::PtBr),
            "Grão-Mestre"
        );
    }
}
