mod matchers;
mod providers;

use self::matchers::{
    is_lockfile_proc_char, match_authorization_header, match_basic_auth, match_cli_flag_value,
    match_local_endpoint, match_lockfile_tuple, match_riot_user_token, match_windows_user_path,
};

/// Maximum byte length for an individual sanitized log message.
pub const MAX_LOG_MESSAGE_BYTES: usize = 512;

fn starts_with_ignore_ascii_case(haystack: &[u8], needle: &[u8]) -> bool {
    haystack.len() >= needle.len() && haystack[..needle.len()].eq_ignore_ascii_case(needle)
}

fn is_token_delimiter(b: u8) -> bool {
    b.is_ascii_whitespace()
        || matches!(
            b,
            b'"' | b'\'' | b',' | b';' | b')' | b']' | b'}' | b'<' | b'>'
        )
}

fn match_static_redaction(
    bytes: &[u8],
    idx: usize,
    first_lower: u8,
    has_colon: bool,
    has_dot: bool,
) -> Option<(&'static str, usize)> {
    match first_lower {
        b'a' if has_colon => {
            if let Some(end) = match_authorization_header(bytes, idx) {
                return Some(("Authorization: <redacted>", end));
            }
        }
        b'b' => {
            if let Some(end) = match_basic_auth(bytes, idx) {
                return Some(("Basic <redacted>", end));
            }
        }
        b'-' if idx + 1 < bytes.len() && bytes[idx + 1] == b'-' => {
            if let Some(end) = match_cli_flag_value(bytes, idx, b"--remoting-auth-token=") {
                return Some(("--remoting-auth-token=<redacted>", end));
            }
            if let Some(end) = match_cli_flag_value(bytes, idx, b"--app-port=") {
                return Some(("--app-port=<redacted>", end));
            }
        }
        b'r' if has_colon => {
            if let Some(end) = match_riot_user_token(bytes, idx) {
                return Some(("riot:<redacted>", end));
            }
        }
        _ => {}
    }

    if has_colon
        && is_lockfile_proc_char(first_lower)
        && let Some(end) = match_lockfile_tuple(bytes, idx)
    {
        return Some(("<redacted_lockfile>", end));
    }
    if has_dot
        && (first_lower.is_ascii_alphanumeric() || matches!(first_lower, b'-' | b'.'))
        && let Some(end) = providers::match_external_provider_domain(bytes, idx)
    {
        return Some(("<redacted_provider>", end));
    }
    if has_colon && matches!(first_lower, b'1' | b'l') {
        return match_local_endpoint(bytes, idx);
    }
    None
}

/// Appends `s` to `out` while capping bytes appended past `base_len` to `max_bytes`.
/// Returns `true` when `s` overflows `max_bytes` and `"..."` truncation was applied.
fn push_bounded(out: &mut String, base_len: usize, max_bytes: usize, s: &str) -> bool {
    if s.is_empty() {
        return false;
    }
    let written = out.len() - base_len;
    if written + s.len() <= max_bytes {
        out.push_str(s);
        return false;
    }
    const SUFFIX: &str = "...";
    if max_bytes <= SUFFIX.len() {
        out.truncate(base_len);
        out.push_str(&SUFFIX[..max_bytes]);
        return true;
    }
    let content_limit = max_bytes - SUFFIX.len();
    if written < content_limit {
        let mut take = (content_limit - written).min(s.len());
        while take > 0 && !s.is_char_boundary(take) {
            take -= 1;
        }
        out.push_str(&s[..take]);
    } else {
        let mut cut = base_len + content_limit;
        while cut > base_len && !out.is_char_boundary(cut) {
            cut -= 1;
        }
        out.truncate(cut);
    }
    out.push_str(SUFFIX);
    true
}

/// Applies mandatory linear redaction, anti-log-injection escaping, and UTF-8 byte truncation
/// in a single pass, appending the result directly into `out`.
pub fn sanitize_into(input: &str, out: &mut String, max_bytes: usize) {
    let bytes = input.as_bytes();
    let has_colon = bytes.contains(&b':');
    let has_dot = bytes.contains(&b'.');
    let base_len = out.len();
    let mut i = 0;

    while i < bytes.len() {
        let b = bytes[i];
        let first_lower = b.to_ascii_lowercase();

        if let Some((replacement, end)) =
            match_static_redaction(bytes, i, first_lower, has_colon, has_dot)
        {
            if push_bounded(out, base_len, max_bytes, replacement) {
                return;
            }
            i = end;
            continue;
        }
        if has_colon
            && first_lower.is_ascii_alphabetic()
            && let Some((drive, sep1, sep2, end)) = match_windows_user_path(bytes, i)
        {
            let redacted = [
                drive, b':', sep1, b'U', b's', b'e', b'r', b's', sep2, b'<', b'r', b'e', b'd',
                b'a', b'c', b't', b'e', b'd', b'>',
            ];
            if let Ok(text) = std::str::from_utf8(&redacted)
                && push_bounded(out, base_len, max_bytes, text)
            {
                return;
            }
            i = end;
            continue;
        }

        if b < 0x80 {
            let overflowed = match b {
                b'\r' => push_bounded(out, base_len, max_bytes, "\\r"),
                b'\n' => push_bounded(out, base_len, max_bytes, "\\n"),
                b'\t' => push_bounded(out, base_len, max_bytes, " "),
                0x00..=0x1F | 0x7F => false,
                _ => push_bounded(out, base_len, max_bytes, &input[i..i + 1]),
            };
            if overflowed {
                return;
            }
            i += 1;
        } else if let Some(ch) = input[i..].chars().next() {
            let ch_len = ch.len_utf8();
            if !ch.is_control()
                && push_bounded(out, base_len, max_bytes, &input[i..i + ch_len])
            {
                return;
            }
            i += ch_len;
        } else {
            break;
        }
    }
}

/// Applies mandatory linear redaction, anti-log-injection escaping, and byte truncation.
pub fn sanitize_log_message(input: &str) -> String {
    let mut out = String::with_capacity(input.len().min(MAX_LOG_MESSAGE_BYTES));
    sanitize_into(input, &mut out, MAX_LOG_MESSAGE_BYTES);
    out
}

#[cfg(test)]
#[path = "sanitizer_tests.rs"]
mod tests;
