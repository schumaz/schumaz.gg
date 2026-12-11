use super::{is_token_delimiter, starts_with_ignore_ascii_case};

const EXTERNAL_PROVIDER_DOMAINS: &[&str] = &["op.gg"];

fn is_host_char(b: u8) -> bool {
    b.is_ascii_alphanumeric() || matches!(b, b'-' | b'.')
}

fn is_external_provider_host(host: &[u8]) -> bool {
    EXTERNAL_PROVIDER_DOMAINS.iter().any(|domain| {
        let d = domain.as_bytes();
        host.eq_ignore_ascii_case(d)
            || (host.len() > d.len()
                && host[host.len() - d.len() - 1] == b'.'
                && host[host.len() - d.len()..].eq_ignore_ascii_case(d))
    })
}

/// Matches full HTTP(S) URLs or bare hostnames belonging to external analytics providers.
pub(super) fn match_external_provider_domain(bytes: &[u8], idx: usize) -> Option<usize> {
    let (has_scheme, after_scheme) = if starts_with_ignore_ascii_case(&bytes[idx..], b"https://") {
        (true, idx + 8)
    } else if starts_with_ignore_ascii_case(&bytes[idx..], b"http://") {
        (true, idx + 7)
    } else {
        if idx > 0 && is_host_char(bytes[idx - 1]) {
            return None;
        }
        (false, idx)
    };

    let mut host_end = after_scheme;
    while host_end < bytes.len() && is_host_char(bytes[host_end]) {
        host_end += 1;
    }
    while host_end > after_scheme && bytes[host_end - 1] == b'.' {
        host_end -= 1;
    }
    if host_end == after_scheme || !is_external_provider_host(&bytes[after_scheme..host_end]) {
        return None;
    }

    let mut end = host_end;
    if end + 1 < bytes.len() && bytes[end] == b':' && bytes[end + 1].is_ascii_digit() {
        end += 1;
        while end < bytes.len() && bytes[end].is_ascii_digit() {
            end += 1;
        }
    }
    if has_scheme || (end < bytes.len() && matches!(bytes[end], b'/' | b'?' | b'#')) {
        while end < bytes.len() && !is_token_delimiter(bytes[end]) {
            end += 1;
        }
    }
    Some(end)
}
