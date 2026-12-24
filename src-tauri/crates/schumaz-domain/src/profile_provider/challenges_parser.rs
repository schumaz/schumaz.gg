use crate::lcu_parsers::is_lcu_error_payload;
use crate::models::{AppLocale, ProfileChallengesSummary};

use super::ranked_parser::{
    normalize_optional_ranked_tier, translate_optional_ranked_tier_for_locale,
};

fn extract_challenge_title(val: &serde_json::Value) -> (String, String) {
    let Some(title_val) = val.get("title") else {
        return (String::new(), String::new());
    };

    if let Some(raw_str) = title_val.as_str() {
        let trimmed = raw_str.trim();
        if trimmed.is_empty() {
            return (String::new(), String::new());
        }
        return (trimmed.to_string(), String::new());
    }

    let Some(obj) = title_val.as_object() else {
        return (String::new(), String::new());
    };

    if obj.get("itemId").and_then(|v| v.as_i64()) == Some(-1) {
        return (String::new(), String::new());
    }

    let title = obj
        .get("name")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("")
        .to_string();

    if title.is_empty() {
        return (String::new(), String::new());
    }

    let raw_level = obj
        .get("challengeTitleData")
        .and_then(|d| d.get("level"))
        .and_then(|v| v.as_str())
        .or_else(|| obj.get("level").and_then(|v| v.as_str()))
        .unwrap_or("");
    let title_level = normalize_optional_ranked_tier(raw_level);

    (title, title_level)
}

/// Parses `/lol-challenges/v1/summary-player-data/local-player` into an optional summary for `locale`.
/// Returns `None` on LCU error payloads or when no level, score, or equipped title is present.
pub fn parse_challenges_summary_for_locale(
    val: &serde_json::Value,
    locale: AppLocale,
) -> Option<ProfileChallengesSummary> {
    if !val.is_object() || is_lcu_error_payload(val) {
        return None;
    }

    let overall_level = val
        .get("overallChallengeLevel")
        .and_then(|v| v.as_str())
        .map(normalize_optional_ranked_tier)
        .unwrap_or_default();

    let total_points = val
        .get("totalChallengeScore")
        .or_else(|| val.get("totalPoints"))
        .or_else(|| val.get("currentPoints"))
        .and_then(|v| v.as_u64())
        .unwrap_or(0);

    let (title, title_level) = extract_challenge_title(val);

    if overall_level.is_empty() && total_points == 0 && title.is_empty() {
        return None;
    }

    let overall_level_label = translate_optional_ranked_tier_for_locale(&overall_level, locale);

    Some(ProfileChallengesSummary {
        overall_level,
        overall_level_label,
        total_points,
        title,
        title_level,
    })
}

/// Parses `/lol-challenges/v1/summary-player-data/local-player` using PT-BR labels.
pub fn parse_challenges_summary(val: &serde_json::Value) -> Option<ProfileChallengesSummary> {
    parse_challenges_summary_for_locale(val, AppLocale::PtBr)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_challenges_summary_full_payload_and_localization() {
        let payload = serde_json::json!({
            "overallChallengeLevel": "DIAMOND",
            "totalChallengeScore": 14250,
            "title": {
                "itemId": 2024,
                "name": "Poroking's Champion",
                "challengeTitleData": { "level": "MASTER" }
            }
        });

        let pt = parse_challenges_summary(&payload).expect("full payload should parse");
        assert_eq!(pt.overall_level, "DIAMOND");
        assert_eq!(pt.overall_level_label, "Diamante");
        assert_eq!(pt.total_points, 14250);
        assert_eq!(pt.title, "Poroking's Champion");
        assert_eq!(pt.title_level, "MASTER");

        let en = parse_challenges_summary_for_locale(&payload, AppLocale::EnUs)
            .expect("full EN payload should parse");
        assert_eq!(en.overall_level_label, "Diamond");
    }

    #[test]
    fn test_parse_challenges_summary_partial_payload_fallbacks() {
        let with_string_title = serde_json::json!({
            "overallChallengeLevel": "NONE",
            "totalPoints": 3100,
            "title": "  Veteran  "
        });
        let parsed =
            parse_challenges_summary(&with_string_title).expect("partial payload should parse");
        assert_eq!(parsed.overall_level, "");
        assert_eq!(parsed.overall_level_label, "");
        assert_eq!(parsed.total_points, 3100);
        assert_eq!(parsed.title, "Veteran");
        assert_eq!(parsed.title_level, "");

        let with_unequipped_title = serde_json::json!({
            "currentPoints": 450,
            "title": { "itemId": -1, "name": "Ignored" }
        });
        let parsed_unequipped = parse_challenges_summary(&with_unequipped_title)
            .expect("points-only payload should parse");
        assert_eq!(parsed_unequipped.total_points, 450);
        assert_eq!(parsed_unequipped.title, "");
    }

    #[test]
    fn test_parse_challenges_summary_rejects_errors_non_objects_and_empty() {
        let err_payload = serde_json::json!({
            "errorCode": "RPC_ERROR",
            "httpStatus": 404,
            "message": "Not found"
        });
        assert!(parse_challenges_summary(&err_payload).is_none());
        assert!(parse_challenges_summary(&serde_json::json!("invalid")).is_none());
        assert!(
            parse_challenges_summary(&serde_json::json!({
                "overallChallengeLevel": "NONE",
                "totalChallengeScore": 0,
                "title": { "itemId": -1, "name": "" }
            }))
            .is_none()
        );
    }
}
