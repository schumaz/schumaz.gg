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

/// Inserts a `<br>` before section tags (`<passive>`, `<active>`, `<unique>`, `<aura>`, `<jadeUnique>`)
/// when Riot's `item.json` glues them directly after sentence-ending punctuation without a line break.
pub(super) fn insert_glued_section_breaks(raw: &str) -> String {
    let mut current = raw.to_string();
    for tag in ["passive", "active", "unique", "aura", "jadeUnique"] {
        let open = format!("<{tag}>");
        let mut next = String::with_capacity(current.len() + 16);
        let mut rest = current.as_str();
        while let Some(pos) = find_ascii_ci(rest, &open) {
            let prefix = &rest[..pos];
            next.push_str(prefix);
            let ends_with_punct = next
                .trim_end_matches(' ')
                .as_bytes()
                .last()
                .is_some_and(|b| matches!(b, b'.' | b'!' | b'?'));
            if ends_with_punct {
                next.push_str("<br>");
            }
            next.push_str(&rest[pos..pos + open.len()]);
            rest = &rest[pos + open.len()..];
        }
        next.push_str(rest);
        current = next;
    }
    current
}

/// Removes placeholder `(0s)` / `(0s, max 0 charges)` cooldown markers emitted by DataDragon's exporter.
pub(super) fn strip_zero_cooldown_placeholders(raw: &str) -> String {
    let mut out = raw.to_string();
    for pattern in [
        "(0s, max 0 charges)",
        "(0s, máx. de 0 cargas)",
        "(0s, máximo de 0 cargas)",
    ] {
        out = out.replace(pattern, "");
    }

    let mut collapsed = String::with_capacity(out.len());
    let mut rest = out.as_str();
    while let Some(pos) = rest.find("(0s)") {
        let prefix = &rest[..pos];
        let after = &rest[pos + 4..];
        let preceded_by_digit = prefix
            .as_bytes()
            .last()
            .is_some_and(|b| b.is_ascii_digit());
        if preceded_by_digit {
            collapsed.push_str(prefix);
            if !after.starts_with('s') {
                collapsed.push('s');
            }
        } else {
            let trimmed_prefix = prefix.trim_end_matches(' ');
            collapsed.push_str(trimmed_prefix);
            if !trimmed_prefix.is_empty()
                && !after.is_empty()
                && !after.starts_with([' ', '<', '\n', '.', ',', ';', ':'])
            {
                collapsed.push(' ');
            }
        }
        rest = after;
    }
    collapsed.push_str(rest);
    collapsed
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
    matches!(trimmed, "per target" | "por alvo" | "per champion" | "por Campeão")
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
pub(super) fn attach_label_colons(raw: &str) -> String {
    let mut current = raw.to_string();
    for tag in ["passive", "active", "unique", "aura", "jadeUnique"] {
        let close = format!("</{tag}>");
        let mut next = String::with_capacity(current.len() + 8);
        let mut rest = current.as_str();
        while let Some(pos) = find_ascii_ci(rest, &close) {
            let prefix = &rest[..pos];
            next.push_str(prefix);
            let after_close = &rest[pos + close.len()..];
            if let Some((br_pos, br_len)) = find_next_br(after_close) {
                let between = &after_close[..br_pos];
                if is_valid_label_suffix(between) {
                    let trimmed_between = between.trim();
                    if !trimmed_between.is_empty() {
                        next.push(' ');
                        next.push_str(trimmed_between);
                    }
                    let already_colon = next.trim_end().ends_with(':');
                    next.push_str(if already_colon { " " } else { ": " });
                    rest = &after_close[br_pos + br_len..];
                    continue;
                }
            }
            next.push_str(&rest[pos..pos + close.len()]);
            rest = after_close;
        }
        next.push_str(rest);
        current = next;
    }
    current
}

fn strip_template_tokens(text: &str) -> String {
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
    out
}

fn strip_orphan_percents(line: &str) -> String {
    let bytes = line.as_bytes();
    let mut out = String::with_capacity(line.len());
    let mut i = 0usize;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let prev_is_digit = i > 0 && bytes[i - 1].is_ascii_digit();
            let prev_space_digit =
                i >= 2 && bytes[i - 1] == b' ' && bytes[i - 2].is_ascii_digit();
            if prev_is_digit {
                out.push('%');
            } else if prev_space_digit {
                out.pop();
                out.push('%');
            } else {
                // Bare '%' without a preceding number (empty DataDragon formula variable).
                if out.ends_with(' ') && bytes.get(i + 1) == Some(&b' ') {
                    i += 1;
                }
            }
            i += 1;
            continue;
        }
        if let Some(ch) = line[i..].chars().next() {
            out.push(ch);
            i += ch.len_utf8();
        } else {
            break;
        }
    }
    out
}

pub(super) fn clean_item_line_artifacts(line: &str) -> String {
    let no_tokens = strip_template_tokens(line);
    let no_orphan_pct = strip_orphan_percents(&no_tokens);
    let normalized = no_orphan_pct
        .replace("for seconds.", ".")
        .replace("for seconds,", ",")
        .replace("for seconds ", " ")
        .replace("every seconds,", "periodically,")
        .replace("every seconds ", "periodically ")
        .replace("heals you for On-Hit", "heals you On-Hit")
        .replace("for to current Health", "for current Health");
    normalized
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .replace(" ,", ",")
        .replace(" .", ".")
        .replace(" !", "!")
        .replace(" ?", "?")
        .replace(" :", ":")
        .replace(" ;", ";")
}
