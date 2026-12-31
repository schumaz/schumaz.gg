use super::{is_token_delimiter, starts_with_ignore_ascii_case};

fn is_word_boundary_before(bytes: &[u8], idx: usize) -> bool {
    idx == 0 || !bytes[idx - 1].is_ascii_alphanumeric()
}

fn is_header_delimiter(b: u8) -> bool {
    matches!(b, b'\r' | b'\n' | b'"' | b'\'' | b',' | b';' | b'}' | b']')
}

fn is_base64_char(b: u8) -> bool {
    b.is_ascii_alphanumeric() || matches!(b, b'+' | b'/' | b'=' | b'_' | b'-')
}

pub(super) fn is_lockfile_proc_char(b: u8) -> bool {
    b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.')
}

pub(super) fn match_authorization_header(bytes: &[u8], idx: usize) -> Option<usize> {
    if !is_word_boundary_before(bytes, idx) {
        return None;
    }
    let prefix = b"authorization:";
    if !starts_with_ignore_ascii_case(&bytes[idx..], prefix) {
        return None;
    }
    let mut end = idx + prefix.len();
    while end < bytes.len() && !is_header_delimiter(bytes[end]) {
        end += 1;
    }
    Some(end)
}

pub(super) fn match_basic_auth(bytes: &[u8], idx: usize) -> Option<usize> {
    if !is_word_boundary_before(bytes, idx) {
        return None;
    }
    let prefix = b"basic ";
    if !starts_with_ignore_ascii_case(&bytes[idx..], prefix) {
        return None;
    }
    let token_start = idx + prefix.len();
    let mut end = token_start;
    while end < bytes.len() && is_base64_char(bytes[end]) {
        end += 1;
    }
    if end.saturating_sub(token_start) < 4 {
        return None;
    }
    Some(end)
}

pub(super) fn match_cli_flag_value(bytes: &[u8], idx: usize, flag: &[u8]) -> Option<usize> {
    if !starts_with_ignore_ascii_case(&bytes[idx..], flag) {
        return None;
    }
    let mut end = idx + flag.len();
    while end < bytes.len() && !is_token_delimiter(bytes[end]) {
        end += 1;
    }
    Some(end)
}

pub(super) fn match_riot_user_token(bytes: &[u8], idx: usize) -> Option<usize> {
    if !is_word_boundary_before(bytes, idx) {
        return None;
    }
    let prefix = b"riot:";
    if !starts_with_ignore_ascii_case(&bytes[idx..], prefix) {
        return None;
    }
    let token_start = idx + prefix.len();
    let mut end = token_start;
    while end < bytes.len() && !is_token_delimiter(bytes[end]) && bytes[end] != b'@' {
        end += 1;
    }
    if end == token_start {
        return None;
    }
    Some(end)
}

pub(super) fn match_local_endpoint(bytes: &[u8], idx: usize) -> Option<(&'static str, usize)> {
    if !is_word_boundary_before(bytes, idx) {
        return None;
    }
    let (label, prefix): (&'static str, &[u8]) =
        if starts_with_ignore_ascii_case(&bytes[idx..], b"127.0.0.1:") {
            ("127.0.0.1:<redacted>", b"127.0.0.1:")
        } else if starts_with_ignore_ascii_case(&bytes[idx..], b"localhost:") {
            ("localhost:<redacted>", b"localhost:")
        } else {
            return None;
        };

    let port_start = idx + prefix.len();
    let mut end = port_start;
    while end < bytes.len() && bytes[end].is_ascii_digit() {
        end += 1;
    }
    let port_len = end.saturating_sub(port_start);
    if (1..=5).contains(&port_len) {
        Some((label, end))
    } else {
        None
    }
}

pub(super) fn match_windows_user_path(bytes: &[u8], idx: usize) -> Option<(u8, u8, u8, usize)> {
    if idx + 9 >= bytes.len() {
        return None;
    }
    if !bytes[idx].is_ascii_alphabetic() || bytes[idx + 1] != b':' {
        return None;
    }
    let sep1 = bytes[idx + 2];
    if sep1 != b'\\' && sep1 != b'/' {
        return None;
    }
    if !starts_with_ignore_ascii_case(&bytes[idx + 3..], b"users") {
        return None;
    }
    let sep2 = bytes[idx + 8];
    if sep2 != b'\\' && sep2 != b'/' {
        return None;
    }
    let user_start = idx + 9;
    let mut end = user_start;
    while end < bytes.len()
        && bytes[end] != b'\\'
        && bytes[end] != b'/'
        && !is_token_delimiter(bytes[end])
    {
        end += 1;
    }
    if end == user_start {
        return None;
    }
    if end < bytes.len() && bytes[end] == b' ' {
        let opening_quote = idx
            .checked_sub(1)
            .map(|p| bytes[p])
            .filter(|&b| b == b'"' || b == b'\'');
        let max_end = (user_start + 64).min(bytes.len());
        let mut probe = end;
        while probe < max_end {
            let b = bytes[probe];
            if b == b'\\' || b == b'/' || opening_quote == Some(b) {
                end = probe;
                break;
            }
            if matches!(
                b,
                b'\r' | b'\n' | b'\t' | b'"' | b'\'' | b',' | b';' | b')' | b']' | b'}' | b'<'
                    | b'>' | b'=' | b':' | b'*' | b'?' | b'|'
            ) {
                break;
            }
            probe += 1;
        }
    }
    Some((bytes[idx], sep1, sep2, end))
}

pub(super) fn match_lockfile_tuple(bytes: &[u8], idx: usize) -> Option<usize> {
    if !is_word_boundary_before(bytes, idx) {
        return None;
    }
    let mut p = idx;
    if starts_with_ignore_ascii_case(&bytes[p..], b"Riot Client:") {
        p += b"Riot Client".len();
    } else {
        while p < bytes.len() && p - idx < 40 && is_lockfile_proc_char(bytes[p]) {
            p += 1;
        }
    }
    if p == idx || p >= bytes.len() || bytes[p] != b':' {
        return None;
    }
    p += 1;

    let pid_start = p;
    while p < bytes.len() && bytes[p].is_ascii_digit() {
        p += 1;
    }
    if !(1..=10).contains(&(p - pid_start)) || p >= bytes.len() || bytes[p] != b':' {
        return None;
    }
    p += 1;

    let port_start = p;
    while p < bytes.len() && bytes[p].is_ascii_digit() {
        p += 1;
    }
    if !(1..=5).contains(&(p - port_start)) || p >= bytes.len() || bytes[p] != b':' {
        return None;
    }
    p += 1;

    let tok_start = p;
    while p < bytes.len()
        && p - tok_start < 128
        && bytes[p] != b':'
        && !is_token_delimiter(bytes[p])
    {
        p += 1;
    }
    if p == tok_start || p >= bytes.len() || bytes[p] != b':' {
        return None;
    }
    p += 1;

    let proto_len = if starts_with_ignore_ascii_case(&bytes[p..], b"https") {
        5
    } else if starts_with_ignore_ascii_case(&bytes[p..], b"http") {
        4
    } else {
        return None;
    };
    let end = p + proto_len;
    if end < bytes.len() && bytes[end].is_ascii_alphanumeric() {
        return None;
    }
    Some(end)
}
