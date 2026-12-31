use crate::build_provider::ddragon::{has_raw_riot_augment_markup, strip_riot_inline_markup};
use crate::models::AppLocale;
use std::borrow::Cow;

const ABILITY_SLOT_MARKER: &str = "__ABILITY_SLOT__";

const EN_SLOT_REPLACEMENTS: &[(&str, &str)] = &[
    ("Your __ABILITY_SLOT__", "Your Ability"),
    ("your __ABILITY_SLOT__", "your Ability"),
    ("Empowered __ABILITY_SLOT__", "Empowered Ability"),
    ("empowered __ABILITY_SLOT__", "empowered Ability"),
    (". __ABILITY_SLOT__", ". An Ability"),
    ("! __ABILITY_SLOT__", "! An Ability"),
];

const PT_SLOT_REPLACEMENTS: &[(&str, &str)] = &[
    (". __ABILITY_SLOT__", ". Uma habilidade"),
    ("! __ABILITY_SLOT__", "! Uma habilidade"),
];

pub fn normalize_opgg_champion_key(raw: &str) -> String {
    raw.chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .flat_map(|c| c.to_lowercase())
        .collect()
}

/// Returns `true` when an augment title looks like an untranslated Riot internal key
/// (e.g. `GoH_PentakillAug_Generic`, `ARAM_BreadAndCheese`) with underscores and no spaces.
pub fn is_internal_augment_key(name: &str) -> bool {
    let trimmed = name.trim();
    trimmed.contains('_') && !trimmed.contains(' ')
}

/// Returns `true` if `desc` contains a standalone unresolved Riot/OP.GG `?` placeholder
/// (such as `"with ?,"`, `"Empower ?!"`, `"Gain ? Attack Range"`, `"every ?s."`),
/// while ignoring legitimate sentence-ending question marks and `"???"`.
pub fn has_unresolved_augment_placeholder(desc: &str) -> bool {
    let bytes = desc.as_bytes();
    for (i, &b) in bytes.iter().enumerate() {
        if b != b'?' {
            continue;
        }
        let prev_is_q = i > 0 && bytes[i - 1] == b'?';
        let next_is_q = i + 1 < bytes.len() && bytes[i + 1] == b'?';
        if prev_is_q || next_is_q {
            continue;
        }
        let prev_boundary =
            i == 0 || bytes[i - 1].is_ascii_whitespace() || matches!(bytes[i - 1], b'(' | b'>');
        let next_boundary = i + 1 == bytes.len()
            || bytes[i + 1].is_ascii_whitespace()
            || matches!(
                bytes[i + 1],
                b',' | b'.' | b'!' | b':' | b';' | b')' | b'%' | b'<'
            )
            || (matches!(bytes[i + 1], b's' | b'x')
                && (i + 2 == bytes.len() || !bytes[i + 2].is_ascii_alphabetic()));
        if prev_boundary && next_boundary {
            return true;
        }
    }
    false
}

/// Replaces OP.GG ability-slot tags (`<font color='#F0C200'>?</font>`) before HTML stripping.
fn replace_ability_slot_font_tags<'a>(raw: &'a str, ability_slot: Option<&str>) -> Cow<'a, str> {
    if !raw.contains("<font") {
        return Cow::Borrowed(raw);
    }
    let replacement = ability_slot
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(ABILITY_SLOT_MARKER);
    let (mut cursor, mut copy_from, mut out) = (0usize, 0usize, None::<String>);

    while let Some(rel) = raw[cursor..].find("<font") {
        let font_pos = cursor + rel;
        let after_font = &raw[font_pos..];
        let Some(gt_rel) = after_font.find('>') else {
            break;
        };
        let after_gt_pos = font_pos + gt_rel + 1;
        let after_gt = &raw[after_gt_pos..];
        if let Some(close_rel) = after_gt.find("</font>")
            && after_gt[..close_rel].trim() == "?"
        {
            let buf = out.get_or_insert_with(|| String::with_capacity(raw.len()));
            buf.push_str(&raw[copy_from..font_pos]);
            buf.push_str(replacement);
            cursor = after_gt_pos + close_rel + "</font>".len();
            copy_from = cursor;
            continue;
        }
        cursor = after_gt_pos;
    }

    match out {
        Some(mut buf) => {
            buf.push_str(&raw[copy_from..]);
            Cow::Owned(buf)
        }
        None => Cow::Borrowed(raw),
    }
}

fn resolve_ability_slot_markers(text: String, locale: AppLocale) -> String {
    if !text.contains(ABILITY_SLOT_MARKER) {
        return text;
    }

    let replacements = match locale {
        AppLocale::EnUs => EN_SLOT_REPLACEMENTS,
        AppLocale::PtBr => PT_SLOT_REPLACEMENTS,
    };
    let mut s = text;
    for &(needle, replacement) in replacements {
        if s.contains(needle) {
            s = s.replace(needle, replacement);
        }
    }

    if s.starts_with(ABILITY_SLOT_MARKER) {
        let start_phrase = match locale {
            AppLocale::EnUs => "An Ability",
            AppLocale::PtBr => "Uma habilidade",
        };
        s = format!("{start_phrase}{}", &s[ABILITY_SLOT_MARKER.len()..]);
    }

    let fallback_phrase = match locale {
        AppLocale::EnUs => "an Ability",
        AppLocale::PtBr => "uma habilidade",
    };
    if s.contains(ABILITY_SLOT_MARKER) {
        s.replace(ABILITY_SLOT_MARKER, fallback_phrase)
    } else {
        s
    }
}

/// Normalizes whitespace and removes spaces before `, . ! : ;` in a single O(N) pass,
/// intentionally preserving spaces before `?` for downstream placeholder sanitization.
fn normalize_inline_spacing(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut pending_space = false;
    for ch in text.chars() {
        if ch.is_whitespace() {
            if !out.is_empty() {
                pending_space = true;
            }
            continue;
        }
        if pending_space {
            if !matches!(ch, ',' | '.' | '!' | ':' | ';') {
                out.push(' ');
            }
            pending_space = false;
        }
        out.push(ch);
    }
    out
}

/// Strips HTML/XML tags in a single pass, converting `<br>` / `<br/>` / `<br />` (ASCII CI)
/// into spaces without intermediate string allocations.
fn strip_html_tags_with_breaks(raw: &str) -> Cow<'_, str> {
    if !raw.contains('<') {
        return Cow::Borrowed(raw);
    }
    let mut out = String::with_capacity(raw.len());
    let mut rest = raw;
    while let Some(lt) = rest.find('<') {
        out.push_str(&rest[..lt]);
        let after_lt = &rest[lt + 1..];
        let Some(gt) = after_lt.find('>') else {
            return Cow::Owned(out);
        };
        let tag_inner = after_lt[..gt].trim();
        if tag_inner
            .trim_end_matches('/')
            .trim_end()
            .eq_ignore_ascii_case("br")
        {
            out.push(' ');
        }
        rest = &after_lt[gt + 1..];
    }
    out.push_str(rest);
    Cow::Owned(out)
}

/// Cleans unresolved numeric or residual `?` placeholders in plain text without inventing numbers.
pub fn sanitize_augment_placeholders(text: &str, locale: AppLocale) -> String {
    if !has_unresolved_augment_placeholder(text) {
        return text.to_string();
    }

    let mut s = match locale {
        AppLocale::EnUs => text
            .replace("every ?s", "periodically")
            .replace("for ?s", "briefly")
            .replace(" ? times", " multiple times")
            .replace(" ? Times", " multiple times")
            .replace("Gain ?% ", "Gain bonus ")
            .replace("gain ?% ", "gain bonus ")
            .replace("Gain ? ", "Gain bonus ")
            .replace("gain ? ", "gain bonus ")
            .replace("and ? ", "and bonus ")
            .replace("Deal an extra ? ", "Deal bonus ")
            .replace("an extra ? ", "bonus ")
            .replace("increased to ? of ", "increased for ")
            .replace("dealing ? ", "dealing ")
            .replace("Score ? ", "Score ")
            .replace(" by ?%", "")
            .replace("1 plus ? ", "additional "),
        AppLocale::PtBr => text
            .replace("a cada ?s", "periodicamente")
            .replace("por ?s", "brevemente")
            .replace(" ?x.", " várias vezes.")
            .replace(" ?x,", " várias vezes,")
            .replace(" ?x ", " várias vezes ")
            .replace("1 + ? projéteis", "projéteis adicionais")
            .replace("aumenta para ? do ", "aumenta para uma parcela maior do ")
            .replace("Recebe ?% de ", "Recebe bônus de ")
            .replace("recebe ?% de ", "recebe bônus de ")
            .replace("Recebe ? de ", "Recebe bônus de ")
            .replace("recebe ? de ", "recebe bônus de ")
            .replace(" e ? de ", " e bônus de ")
            .replace("concede ? de ", "concede ")
            .replace("Concede ? de ", "Concede ")
            .replace("causará ? de ", "causará ")
            .replace("Causa ? de dano adicional", "Causa dano adicional")
            .replace("causando ? de ", "causando ")
            .replace("consiga ? ", "consiga ")
            .replace(" em ?%", "")
            .replace(" ? de ", " "),
    };

    if s.ends_with(" ?x") {
        let suffix = match locale {
            AppLocale::EnUs => " multiple times",
            AppLocale::PtBr => " várias vezes",
        };
        s = format!("{}{suffix}", &s[..s.len() - 3]);
    }

    // Generic cleanup for any remaining mid-sentence standalone `?` placeholder.
    s = s
        .replace(" ?% ", " ")
        .replace(" ?%", "")
        .replace(" ?s.", ".")
        .replace(" ?s,", ",")
        .replace(" ?s ", " ")
        .replace(" ? ", " ")
        .replace(" ?,", ",")
        .replace(" ?.", ".")
        .replace(" ?!", "!")
        .replace(" ?:", ":")
        .replace(". ? ", ". ")
        .replace("! ? ", "! ");

    if let Some(stripped) = s.strip_prefix("? ") {
        s = stripped.to_string();
    }

    normalize_inline_spacing(&s)
}

fn clean_augment_description_inner(raw: &str, locale: Option<AppLocale>) -> String {
    let stripped = strip_html_tags_with_breaks(raw);
    let without_riot_tokens: Cow<'_, str> = if has_raw_riot_augment_markup(&stripped) {
        Cow::Owned(strip_riot_inline_markup(&stripped, locale))
    } else {
        stripped
    };
    normalize_inline_spacing(&without_riot_tokens)
}

pub fn clean_augment_description(raw: &str) -> String {
    clean_augment_description_inner(raw, None)
}

/// Cleans HTML augment descriptions while resolving `<font color='#F0C200'>?</font>` ability-slot
/// tokens (using `ability_slot` when known or a localized term), Riot inline markup, and `?` placeholders.
pub fn clean_augment_description_with_context(
    raw: &str,
    locale: AppLocale,
    ability_slot: Option<&str>,
) -> String {
    let pre = replace_ability_slot_font_tags(raw, ability_slot);
    let stripped = clean_augment_description_inner(&pre, Some(locale));
    let with_slots = resolve_ability_slot_markers(stripped, locale);
    if has_unresolved_augment_placeholder(&with_slots) {
        sanitize_augment_placeholders(&with_slots, locale)
    } else {
        with_slots
    }
}

pub(crate) fn round_pct(val: f64) -> f64 {
    let pct = if val <= 1.0 { val * 100.0 } else { val };
    (pct * 10.0).round() / 10.0
}

#[cfg(test)]
#[path = "sanitize_tests.rs"]
mod sanitize_tests;
