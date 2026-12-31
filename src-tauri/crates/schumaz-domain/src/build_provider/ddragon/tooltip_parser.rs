use super::super::models::ItemMetadata;
use super::item_parser::RawDDragonItemsResponse;
use super::tooltip_cleanup::{
    attach_label_colons, find_ascii_ci, insert_glued_section_breaks, push_cleaned_item_line,
    push_normalized_line, strip_xml_blocks, strip_zero_cooldown_placeholders,
};
use serde::Deserialize;
use std::borrow::Cow;
use std::collections::HashMap;

const MAX_ITEM_STATS_LINES: usize = 8;
const MAX_ITEM_FALLBACK_DESC_CHARS: usize = 360;
const IGNORED_ITEM_BLOCKS: &[(&str, &str)] = &[
    ("<stats>", "</stats>"),
    ("<rules>", "</rules>"),
    ("<jadeRules>", "</jadeRules>"),
    ("<flavorText>", "</flavorText>"),
];

/// Extracts the inner substring of the first `open...close` block (ASCII case-insensitive).
fn extract_xml_block<'a>(raw: &'a str, open: &str, close: &str) -> Option<&'a str> {
    if !raw.contains('<') {
        return None;
    }
    let start_rel = find_ascii_ci(raw, open)?;
    let after_open = &raw[start_rel + open.len()..];
    let end_rel = find_ascii_ci(after_open, close)?;
    Some(&after_open[..end_rel])
}

fn decode_html_entities(input: &str) -> Cow<'_, str> {
    if !input.contains('&') {
        return Cow::Borrowed(input);
    }
    Cow::Owned(
        input
            .replace("&nbsp;", " ")
            .replace("&amp;", "&")
            .replace("&lt;", "<")
            .replace("&gt;", ">")
            .replace("&quot;", "\"")
            .replace("&#39;", "'")
            .replace("&apos;", "'"),
    )
}

/// Sanitizes DataDragon HTML/XML markup (`<br>`, `<lol-uikit-tooltipped-keyword>`, `<font>`, etc.)
/// into clean multiline plain text preserving line breaks without any raw tags or HTML entities.
pub fn sanitize_ddragon_html(raw: &str) -> String {
    if raw.trim().is_empty() {
        return String::new();
    }

    let stripped: Cow<'_, str> = if !raw.contains('<') {
        Cow::Borrowed(raw)
    } else {
        let mut out = String::with_capacity(raw.len());
        let bytes = raw.as_bytes();
        let mut i = 0usize;
        while i < bytes.len() {
            if bytes[i] == b'<' {
                let slice = &raw[i..];
                if let Some(close_rel) = slice.find('>') {
                    let tag_inner = slice[1..close_rel].trim();
                    let tag_name = tag_inner
                        .trim_start_matches('/')
                        .split(|c: char| c.is_whitespace() || c == '/')
                        .next()
                        .unwrap_or("");
                    if tag_name.eq_ignore_ascii_case("br")
                        || tag_name.eq_ignore_ascii_case("hr")
                        || tag_name.eq_ignore_ascii_case("li")
                    {
                        out.push('\n');
                    }
                    i += close_rel + 1;
                    continue;
                }
                // Malformed unclosed tag: stop copying raw markup.
                break;
            }
            if let Some(ch) = raw[i..].chars().next() {
                out.push(ch);
                i += ch.len_utf8();
            } else {
                break;
            }
        }
        Cow::Owned(out)
    };

    let decoded = decode_html_entities(&stripped);
    let mut result = String::with_capacity(decoded.len());
    let mut needs_sep = false;
    for line in decoded.lines() {
        if push_normalized_line(&mut result, line, needs_sep) {
            needs_sep = true;
        }
    }
    result
}

fn truncate_on_word_boundary(text: String, max_chars: usize) -> String {
    if text.chars().count() <= max_chars {
        return text;
    }
    let prefix: String = text.chars().take(max_chars).collect();
    let cut = prefix
        .rfind(|c: char| c.is_whitespace())
        .filter(|&idx| idx > max_chars / 2)
        .unwrap_or(prefix.len());
    let trimmed = prefix[..cut]
        .trim_end_matches(|c: char| c.is_whitespace() || matches!(c, ',' | ';' | ':' | '-'));
    format!("{trimmed}…")
}

/// Extracts localized stat lines from DataDragon `item.json` `<stats>...</stats>` markup.
pub fn extract_item_stats(description: &str) -> Vec<String> {
    let Some(stats_block) = extract_xml_block(description, "<stats>", "</stats>") else {
        return Vec::new();
    };
    sanitize_ddragon_html(stats_block)
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .take(MAX_ITEM_STATS_LINES)
        .map(str::to_string)
        .collect()
}

/// Extracts a clean item effect summary preferring DataDragon `description` (source of truth in
/// modern patches, since `plaintext` often holds stale text from unrelated/reworked items).
///
/// Stat-only items with `<stats>` (`has_stats == true`) and no passive/active effects return `""`
/// to avoid redundant or obsolete `plaintext` hints. Legacy items with neither `<stats>` nor
/// effect body fall back to sanitized `plaintext`.
pub fn extract_item_plaintext(plaintext: &str, description: &str, has_stats: bool) -> String {
    if !description.trim().is_empty() {
        let without_ignored = strip_xml_blocks(description, IGNORED_ITEM_BLOCKS);
        let with_breaks = insert_glued_section_breaks(&without_ignored);
        let without_zero_cd = strip_zero_cooldown_placeholders(&with_breaks);
        let with_colons = attach_label_colons(&without_zero_cd);
        let sanitized = sanitize_ddragon_html(&with_colons);
        let mut cleaned = String::with_capacity(sanitized.len());
        let mut needs_sep = false;
        for line in sanitized.lines() {
            if push_cleaned_item_line(&mut cleaned, line, needs_sep) {
                needs_sep = true;
            }
        }
        if !cleaned.is_empty() {
            return truncate_on_word_boundary(cleaned, MAX_ITEM_FALLBACK_DESC_CHARS);
        }
        if has_stats {
            return String::new();
        }
    }
    sanitize_ddragon_html(plaintext)
}

pub(super) fn parse_ddragon_items_from_raw(
    raw: &RawDDragonItemsResponse,
) -> HashMap<i32, ItemMetadata> {
    let Some(data) = raw.data.as_ref() else {
        return HashMap::new();
    };

    let mut map = HashMap::with_capacity(data.len());
    for (id_str, item_val) in data {
        let Ok(id) = id_str.parse::<i32>() else {
            continue;
        };
        let sanitized_name = sanitize_ddragon_html(item_val.name.as_deref().unwrap_or(""));
        let name = sanitized_name
            .lines()
            .next()
            .map(str::trim)
            .unwrap_or("")
            .to_string();
        if name.is_empty() {
            continue;
        }
        let gold_total = item_val
            .gold
            .as_ref()
            .and_then(|g| g.total)
            .unwrap_or(0)
            .max(0) as i32;
        let raw_plaintext = item_val.plaintext.as_deref().unwrap_or("");
        let raw_description = item_val.description.as_deref().unwrap_or("");

        let stats = extract_item_stats(raw_description);
        let plaintext = extract_item_plaintext(raw_plaintext, raw_description, !stats.is_empty());

        map.insert(
            id,
            ItemMetadata {
                id,
                name,
                gold_total,
                stats,
                plaintext,
            },
        );
    }

    map
}

/// Parses DataDragon `{locale}/item.json` into a lightweight tooltip metadata map keyed by item ID.
pub fn parse_ddragon_items(items_json: &serde_json::Value) -> HashMap<i32, ItemMetadata> {
    let Ok(raw) = RawDDragonItemsResponse::deserialize(items_json) else {
        return HashMap::new();
    };
    parse_ddragon_items_from_raw(&raw)
}
