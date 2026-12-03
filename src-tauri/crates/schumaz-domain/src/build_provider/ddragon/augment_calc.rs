use serde_json::{Map, Value};

/// Formats a numeric augment value up to 2 decimal places without trailing zeros.
pub(super) fn format_data_value(val: f64) -> String {
    let rounded = (val * 100.0).round() / 100.0;
    if rounded.abs() < 1e-6 {
        return "0".to_string();
    }
    if rounded.fract().abs() < 1e-6 {
        return format!("{}", rounded.round() as i64);
    }
    let formatted = format!("{:.2}", rounded);
    formatted
        .trim_end_matches('0')
        .trim_end_matches('.')
        .to_string()
}

fn find_ci<'a>(map: &'a Map<String, Value>, key: &str) -> Option<&'a Value> {
    map.get(key).or_else(|| {
        map.iter()
            .find(|(k, _)| k.eq_ignore_ascii_case(key))
            .map(|(_, v)| v)
    })
}

fn strip_spell_prefix(key: &str) -> &str {
    let trimmed = key.trim();
    trimmed
        .rsplit_once(':')
        .map(|(_, suffix)| suffix.trim())
        .filter(|s| !s.is_empty())
        .unwrap_or(trimmed)
}

fn lookup_max_level(dv: &Map<String, Value>) -> usize {
    let Some(val) = find_ci(dv, "MaxLevel") else {
        return 1;
    };
    let raw = val.as_f64().or_else(|| {
        val.as_array()
            .and_then(|arr| arr.first())
            .and_then(|v| v.as_f64())
    });
    match raw {
        Some(n) if n.is_finite() => (n.round() as isize).max(1) as usize,
        _ => 1,
    }
}

/// Resolves a `dataValues` entry as a rank series (`1..=MaxLevel`), stripping any
/// `spell.<Name>:` prefix and falling back to index `0` for single-element arrays.
pub(super) fn lookup_data_values_series(dv: &Map<String, Value>, key: &str) -> Option<Vec<f64>> {
    let clean_key = strip_spell_prefix(key);
    let val = find_ci(dv, clean_key)?;
    if let Some(scalar) = val.as_f64() {
        return Some(vec![scalar]);
    }
    let arr = val.as_array()?;
    if arr.is_empty() {
        return None;
    }
    if arr.len() == 1 {
        return arr[0].as_f64().map(|v| vec![v]);
    }
    let max_level = lookup_max_level(dv).min(arr.len() - 1).max(1);
    let series: Vec<f64> = arr[1..=max_level]
        .iter()
        .filter_map(|v| v.as_f64())
        .collect();
    if series.is_empty() {
        arr.first().and_then(|v| v.as_f64()).map(|v| vec![v])
    } else {
        Some(series)
    }
}

/// Formats a rank progression series, collapsing identical ranks (e.g. `[25, 25]` -> `"25"`)
/// and joining distinct ranks with `"/"` (e.g. `[0.2, 0.3, 0.45]` * 100 -> `"20/30/45"`).
pub(super) fn format_series(values: &[f64], mult: f64, suffix: &str) -> Option<String> {
    let parts: Vec<String> = values
        .iter()
        .map(|&v| format_data_value(v * mult))
        .collect();
    let first = parts.first()?;
    if parts.iter().all(|p| p == first) {
        Some(format!("{first}{suffix}"))
    } else {
        Some(format!("{}{suffix}", parts.join("/")))
    }
}

fn extract_named_data_value_from_part<'a>(
    part: &'a Value,
    dv: &Map<String, Value>,
) -> Option<&'a str> {
    let part_type = part.get("__type").and_then(|v| v.as_str()).unwrap_or("");
    if part_type == "NamedDataValueCalculationPart"
        && let Some(name) = part.get("mDataValue").and_then(|v| v.as_str())
        && lookup_data_values_series(dv, name).is_some()
    {
        return Some(name);
    }
    if part_type == "SumOfSubPartsCalculationPart"
        && let Some(subparts) = part.get("mSubparts").and_then(|v| v.as_array())
    {
        for sub in subparts {
            if let Some(name) = extract_named_data_value_from_part(sub, dv) {
                return Some(name);
            }
        }
    }
    None
}

/// Best-effort resolution of a Riot `GameCalculation` token (`calculations[key]`)
/// using static base `NamedDataValueCalculationPart` or `ByCharLevelInterpolationCalculationPart`.
pub(super) fn resolve_calculation_token(
    calcs: &Map<String, Value>,
    dv: Option<&Map<String, Value>>,
    key: &str,
    mult: f64,
    next_is_percent: bool,
) -> Option<String> {
    let clean_key = strip_spell_prefix(key);
    let calc = find_ci(calcs, clean_key)?;
    let display_as_percent = calc
        .get("mDisplayAsPercent")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    let effective_mult = if display_as_percent {
        mult * 100.0
    } else {
        mult
    };
    let suffix = if display_as_percent && !next_is_percent {
        "%"
    } else {
        ""
    };

    let parts = calc.get("mFormulaParts").and_then(|v| v.as_array())?;
    if let Some(dv_map) = dv {
        for part in parts {
            if let Some(dv_key) = extract_named_data_value_from_part(part, dv_map)
                && let Some(series) = lookup_data_values_series(dv_map, dv_key)
                && let Some(formatted) = format_series(&series, effective_mult, suffix)
            {
                return Some(formatted);
            }
        }
    }

    for part in parts {
        let part_type = part.get("__type").and_then(|v| v.as_str()).unwrap_or("");
        if part_type == "ByCharLevelInterpolationCalculationPart"
            && let (Some(start), Some(end)) = (
                part.get("mStartValue").and_then(|v| v.as_f64()),
                part.get("mEndValue").and_then(|v| v.as_f64()),
            )
        {
            let s = format_data_value(start * effective_mult);
            let e = format_data_value(end * effective_mult);
            return if s == e {
                Some(format!("{s}{suffix}"))
            } else {
                Some(format!("{s}–{e}{suffix}"))
            };
        }
    }

    None
}
