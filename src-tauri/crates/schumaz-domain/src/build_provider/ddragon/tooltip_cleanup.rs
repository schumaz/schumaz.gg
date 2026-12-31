use std::borrow::Cow;

const SECTION_OPEN_TAGS: &[&str] = &[
    "<passive>",
    "<active>",
    "<unique>",
    "<aura>",
    "<jadeUnique>",
];
const SECTION_CLOSE_TAGS: &[&str] = &[
    "</passive>",
    "</active>",
    "</unique>",
    "</aura>",
    "</jadeUnique>",
];
const ZERO_CD_CHARGE_PATTERNS: &[&str] = &[
    "(0s, max 0 charges)",
    "(0s, máx. de 0 cargas)",
    "(0s, máximo de 0 cargas)",
];
const ARTIFACT_PHRASES: &[(&str, &str)] = &[
    ("for seconds.", "."),
    ("for seconds,", ","),
    ("for seconds ", " "),
    ("every seconds,", "periodically,"),
    ("every seconds ", "periodically "),
    ("heals you for On-Hit", "heals you On-Hit"),
    ("for to current Health", "for current Health"),
];

pub(super) fn find_ascii_ci(haystack: &str, needle: &str) -> Option<usize> {
    if needle.is_empty() {
        return Some(0);
    }
    let h = haystack.as_bytes();
    let n = needle.as_bytes();
    if n.len() > h.len() {
        return None;
    }
    h.windows(n.len()).position(|w| w.eq_ignore_ascii_case(n))
}

fn match_ascii_ci_prefix<'a>(tail: &str, candidates: &[&'a str]) -> Option<&'a str> {
    candidates.iter().copied().find(|c| {
        tail.len() >= c.len() && tail.as_bytes()[..c.len()].eq_ignore_ascii_case(c.as_bytes())
    })
}

fn finish_cow<'a>(raw: &'a str, out: Option<String>, copy_from: usize) -> Cow<'a, str> {
    match out {
        Some(mut buf) => {
            buf.push_str(&raw[copy_from..]);
            Cow::Owned(buf)
        }
        None => Cow::Borrowed(raw),
    }
}

/// Removes all occurrences of the provided `(open, close)` XML blocks (ASCII case-insensitive)
/// in a single pass, returning a borrowed slice when no block matches.
pub(super) fn strip_xml_blocks<'a>(raw: &'a str, blocks: &[(&str, &str)]) -> Cow<'a, str> {
    if !raw.contains('<') {
        return Cow::Borrowed(raw);
    }
    let (mut cursor, mut copy_from, mut out) = (0usize, 0usize, None::<String>);
    while let Some(rel) = raw[cursor..].find('<') {
        let pos = cursor + rel;
        let tail = &raw[pos..];
        if let Some((open, close)) = blocks.iter().find(|(open, _)| {
            tail.len() >= open.len()
                && tail.as_bytes()[..open.len()].eq_ignore_ascii_case(open.as_bytes())
        }) {
            let buf = out.get_or_insert_with(|| String::with_capacity(raw.len()));
            buf.push_str(&raw[copy_from..pos]);
            let after_open = &tail[open.len()..];
            if let Some(end_rel) = find_ascii_ci(after_open, close) {
                cursor = pos + open.len() + end_rel + close.len();
                copy_from = cursor;
            } else {
                copy_from = raw.len();
                break;
            }
        } else {
            cursor = pos + 1;
        }
    }
    finish_cow(raw, out, copy_from)
}

/// Inserts a `<br>` before section tags (`<passive>`, `<active>`, `<unique>`, `<aura>`, `<jadeUnique>`)
/// when Riot's `item.json` glues them directly after sentence-ending punctuation without a line break.
pub(super) fn insert_glued_section_breaks(raw: &str) -> Cow<'_, str> {
    if !raw.contains('<') {
        return Cow::Borrowed(raw);
    }
    let (mut cursor, mut copy_from, mut out) = (0usize, 0usize, None::<String>);
    while let Some(rel) = raw[cursor..].find('<') {
        let pos = cursor + rel;
        let tail = &raw[pos..];
        if let Some(open) = match_ascii_ci_prefix(tail, SECTION_OPEN_TAGS) {
            let ends_with_punct = raw[..pos]
                .trim_end_matches(' ')
                .as_bytes()
                .last()
                .is_some_and(|b| matches!(b, b'.' | b'!' | b'?'));
            if ends_with_punct {
                let buf = out.get_or_insert_with(|| String::with_capacity(raw.len() + 16));
                buf.push_str(&raw[copy_from..pos]);
                buf.push_str("<br>");
                buf.push_str(&tail[..open.len()]);
                copy_from = pos + open.len();
            }
            cursor = pos + open.len();
        } else {
            cursor = pos + 1;
        }
    }
    finish_cow(raw, out, copy_from)
}

/// Removes placeholder `(0s)` / `(0s, max 0 charges)` cooldown markers emitted by DataDragon's exporter.
pub(super) fn strip_zero_cooldown_placeholders(raw: &str) -> Cow<'_, str> {
    if !raw.contains("(0s") {
        return Cow::Borrowed(raw);
    }
    let (mut cursor, mut copy_from, mut out) = (0usize, 0usize, None::<String>);
    while let Some(rel) = raw[cursor..].find("(0s") {
        let pos = cursor + rel;
        let tail = &raw[pos..];
        if let Some(pat) = ZERO_CD_CHARGE_PATTERNS
            .iter()
            .find(|p| tail.starts_with(**p))
        {
            out.get_or_insert_with(|| String::with_capacity(raw.len()))
                .push_str(&raw[copy_from..pos]);
            cursor = pos + pat.len();
            copy_from = cursor;
        } else if tail.starts_with("(0s)") {
            let buf = out.get_or_insert_with(|| String::with_capacity(raw.len()));
            buf.push_str(&raw[copy_from..pos]);
            let after = &raw[pos + 4..];
            if buf.as_bytes().last().is_some_and(|b| b.is_ascii_digit()) {
                if !after.starts_with('s') {
                    buf.push('s');
                }
            } else {
                let trimmed_len = buf.trim_end_matches(' ').len();
                buf.truncate(trimmed_len);
                if !buf.is_empty()
                    && !after.is_empty()
                    && !after.starts_with([' ', '<', '\n', '.', ',', ';', ':'])
                {
                    buf.push(' ');
                }
            }
            cursor = pos + 4;
            copy_from = cursor;
        } else {
            cursor = pos + 3;
        }
    }
    finish_cow(raw, out, copy_from)
}

fn is_valid_label_suffix(suffix: &str) -> bool {
    let trimmed = suffix.trim();
    if trimmed.is_empty() {
        return true;
    }
    if trimmed.contains(['<', '.', '!', '?', ':']) {
        return false;
    }
    if trimmed.starts_with('(') && trimmed.len() <= 36 {
        return true;
    }
    if let Some(rest) = trimmed.strip_suffix('s')
        && !rest.is_empty()
        && rest.bytes().all(|b| b.is_ascii_digit())
    {
        return true;
    }
    matches!(
        trimmed,
        "per target" | "por alvo" | "per champion" | "por Campeão"
    )
}

fn find_next_br(rest: &str) -> Option<(usize, usize)> {
    let tag_start = rest.find('<')?;
    let tail = &rest[tag_start..];
    for (pat, len) in [("<br>", 4), ("<br/>", 5), ("<br />", 6)] {
        if tail.len() >= len && tail.as_bytes()[..len].eq_ignore_ascii_case(pat.as_bytes()) {
            return Some((tag_start, len));
        }
    }
    None
}

/// Joins item effect titles (`</passive><br>`, `</active> (3 charges)<br>`, etc.) with `": "` when no colon is present.
pub(super) fn attach_label_colons(raw: &str) -> Cow<'_, str> {
    if !raw.contains("</") {
        return Cow::Borrowed(raw);
    }
    let (mut cursor, mut copy_from, mut out) = (0usize, 0usize, None::<String>);
    while let Some(rel) = raw[cursor..].find("</") {
        let pos = cursor + rel;
        let tail = &raw[pos..];
        if let Some(close) = match_ascii_ci_prefix(tail, SECTION_CLOSE_TAGS) {
            let after_close = &tail[close.len()..];
            if let Some((br_pos, br_len)) = find_next_br(after_close)
                && is_valid_label_suffix(&after_close[..br_pos])
            {
                let buf = out.get_or_insert_with(|| String::with_capacity(raw.len() + 8));
                buf.push_str(&raw[copy_from..pos]);
                let trimmed_between = after_close[..br_pos].trim();
                if !trimmed_between.is_empty() {
                    buf.push(' ');
                    buf.push_str(trimmed_between);
                }
                buf.push_str(if buf.trim_end().ends_with(':') { " " } else { ": " });
                cursor = pos + close.len() + br_pos + br_len;
                copy_from = cursor;
                continue;
            }
            cursor = pos + close.len();
        } else {
            cursor = pos + 2;
        }
    }
    finish_cow(raw, out, copy_from)
}

fn strip_template_tokens(text: &str) -> Cow<'_, str> {
    if !text.contains("{{") {
        return Cow::Borrowed(text);
    }
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(start) = rest.find("{{") {
        out.push_str(&rest[..start]);
        if let Some(end_rel) = rest[start + 2..].find("}}") {
            rest = &rest[start + 2 + end_rel + 2..];
        } else {
            rest = "";
            break;
        }
    }
    out.push_str(rest);
    Cow::Owned(out)
}

fn strip_orphan_percents(line: &str) -> Cow<'_, str> {
    if !line.contains('%') {
        return Cow::Borrowed(line);
    }
    let bytes = line.as_bytes();
    let mut copy_from = 0usize;
    let mut out: Option<String> = None;
    let mut i = 0usize;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let prev_is_digit = i > 0 && bytes[i - 1].is_ascii_digit();
            let prev_space_digit =
                i >= 2 && bytes[i - 1] == b' ' && bytes[i - 2].is_ascii_digit();
            if prev_is_digit {
                i += 1;
                continue;
            }
            let buf = out.get_or_insert_with(|| String::with_capacity(line.len()));
            if prev_space_digit {
                buf.push_str(&line[copy_from..i - 1]);
                buf.push('%');
            } else {
                // Bare '%' without a preceding number (empty DataDragon formula variable).
                buf.push_str(&line[copy_from..i]);
                if buf.ends_with(' ') && bytes.get(i + 1) == Some(&b' ') {
                    i += 1;
                }
            }
            i += 1;
            copy_from = i;
            continue;
        }
        i += 1;
    }
    finish_cow(line, out, copy_from)
}

fn replace_artifact_phrases(line: &str) -> Cow<'_, str> {
    let bytes = line.as_bytes();
    let (mut copy_from, mut out, mut i) = (0usize, None::<String>, 0usize);
    while i < bytes.len() {
        if matches!(bytes[i], b'f' | b'e' | b'h')
            && let Some((needle, replacement)) = ARTIFACT_PHRASES
                .iter()
                .find(|(needle, _)| line[i..].starts_with(*needle))
        {
            let buf = out.get_or_insert_with(|| String::with_capacity(line.len()));
            buf.push_str(&line[copy_from..i]);
            buf.push_str(replacement);
            i += needle.len();
            copy_from = i;
            continue;
        }
        i += 1;
    }
    finish_cow(line, out, copy_from)
}

/// Normalizes whitespace and removes spaces before `, . ! ? : ;` in a single O(N) pass.
/// Appends `'\n'` before content only when `needs_sep` is true and the line is non-empty.
pub(super) fn push_normalized_line(out: &mut String, line: &str, needs_sep: bool) -> bool {
    let mut pending_space = false;
    let mut wrote_any = false;
    for ch in line.chars() {
        if ch.is_whitespace() {
            if wrote_any {
                pending_space = true;
            }
            continue;
        }
        if !wrote_any && needs_sep {
            out.push('\n');
        }
        if pending_space {
            if !matches!(ch, ',' | '.' | '!' | '?' | ':' | ';') {
                out.push(' ');
            }
            pending_space = false;
        }
        out.push(ch);
        wrote_any = true;
    }
    wrote_any
}

pub(super) fn push_cleaned_item_line(out: &mut String, line: &str, needs_sep: bool) -> bool {
    let no_tokens = strip_template_tokens(line);
    let no_orphan_pct = strip_orphan_percents(&no_tokens);
    let normalized = replace_artifact_phrases(&no_orphan_pct);
    push_normalized_line(out, &normalized, needs_sep)
}
