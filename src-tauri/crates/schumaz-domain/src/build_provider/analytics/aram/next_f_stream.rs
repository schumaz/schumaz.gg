/// Result of scanning a decoded Next.js RSC buffer for a target JSON array.
pub(crate) enum ArraySearch<'a> {
    Found(&'a str),
    Incomplete(usize),
    NotFound,
}

/// Outcome of streaming `self.__next_f.push([1,"..."])` chunks for a JSON array.
pub(crate) enum NextFArrayResult {
    Found(String),
    Malformed,
    NotFound,
}

/// Length of the longest non-empty suffix of `haystack` that is a prefix of `needle`.
/// `needle` must be pure ASCII so the returned byte length always lands on a UTF-8 boundary.
fn suffix_prefix_overlap(haystack: &str, needle: &str) -> usize {
    let h = haystack.as_bytes();
    let n = needle.as_bytes();
    let max_len = h.len().min(n.len().saturating_sub(1));
    for len in (1..=max_len).rev() {
        if h[h.len() - len..] == n[..len] {
            return len;
        }
    }
    0
}

/// Extracts a balanced JSON `[...]` slice starting at `array_start_idx`.
pub(crate) fn extract_balanced_json_array(source: &str, array_start_idx: usize) -> Option<&str> {
    let bytes = source.as_bytes();
    if bytes.get(array_start_idx) != Some(&b'[') {
        return None;
    }

    let mut depth = 0usize;
    let mut in_string = false;
    let mut escaped = false;

    for (offset, &b) in bytes[array_start_idx..].iter().enumerate() {
        if in_string {
            if escaped {
                escaped = false;
            } else if b == b'\\' {
                escaped = true;
            } else if b == b'"' {
                in_string = false;
            }
        } else {
            match b {
                b'"' => in_string = true,
                b'[' => depth += 1,
                b']' => {
                    depth = depth.saturating_sub(1);
                    if depth == 0 {
                        return Some(&source[array_start_idx..=array_start_idx + offset]);
                    }
                }
                _ => {}
            }
        }
    }

    None
}

/// Streams `self.__next_f.push([1,"..."])` chunks on demand, decoding only chunks that can
/// contribute to the target marker and stopping as soon as the balanced JSON array is found.
/// Falls back to scanning `html` directly when no non-empty Next.js flight chunks exist.
pub(crate) fn find_next_f_json_array<F>(
    html: &str,
    marker: &str,
    escaped_marker: &str,
    raw_hint: &str,
    mut find_in_source: F,
) -> NextFArrayResult
where
    F: FnMut(&str) -> ArraySearch<'_>,
{
    const PREFIX: &str = "self.__next_f.push([1,";
    let bytes = html.as_bytes();
    let mut cursor = 0usize;
    let mut saw_non_empty_chunk = false;
    let mut carry = String::new();
    let mut accumulating_array = false;

    while let Some(rel_idx) = html[cursor..].find(PREFIX) {
        let start = cursor + rel_idx + PREFIX.len();
        if start >= bytes.len() || bytes[start] != b'"' {
            cursor = start;
            continue;
        }

        let mut i = start + 1;
        let mut escaped = false;
        while i < bytes.len() {
            let b = bytes[i];
            if escaped {
                escaped = false;
            } else if b == b'\\' {
                escaped = true;
            } else if b == b'"' {
                break;
            }
            i += 1;
        }

        if i >= bytes.len() || bytes[i] != b'"' {
            break;
        }

        let literal = &html[start..=i];
        let literal_inner = &html[start + 1..i];
        cursor = i + 1;
        if literal_inner.is_empty() {
            continue;
        }
        saw_non_empty_chunk = true;

        if carry.is_empty()
            && !literal_inner.contains(raw_hint)
            && suffix_prefix_overlap(literal_inner, escaped_marker) == 0
        {
            continue;
        }

        let Ok(decoded) = serde_json::from_str::<String>(literal) else {
            continue;
        };

        let search_buf: &str = if carry.is_empty() {
            &decoded
        } else {
            carry.push_str(&decoded);
            &carry
        };

        match find_in_source(search_buf) {
            ArraySearch::Found(slice) => return NextFArrayResult::Found(slice.to_string()),
            ArraySearch::Incomplete(start_idx) => {
                accumulating_array = true;
                if carry.is_empty() {
                    carry.push_str(&decoded[start_idx..]);
                } else if start_idx > 0 {
                    carry.drain(..start_idx);
                }
            }
            ArraySearch::NotFound => {
                accumulating_array = false;
                let overlap = suffix_prefix_overlap(search_buf, marker);
                if overlap > 0 {
                    let tail_start = search_buf.len() - overlap;
                    if carry.is_empty() {
                        carry.push_str(&decoded[tail_start..]);
                    } else if tail_start > 0 {
                        carry.drain(..tail_start);
                    }
                } else {
                    carry.clear();
                }
            }
        }
    }

    if accumulating_array {
        return NextFArrayResult::Malformed;
    }

    if !saw_non_empty_chunk {
        return match find_in_source(html) {
            ArraySearch::Found(slice) => NextFArrayResult::Found(slice.to_string()),
            ArraySearch::Incomplete(_) => NextFArrayResult::Malformed,
            ArraySearch::NotFound => NextFArrayResult::NotFound,
        };
    }

    NextFArrayResult::NotFound
}

#[cfg(test)]
mod tests {
    use super::*;

    fn find_champions(source: &str) -> ArraySearch<'_> {
        let marker = "\"champions\":[{\"key\":";
        let Some(marker_idx) = source.find(marker) else {
            return ArraySearch::NotFound;
        };
        let array_start = marker_idx + "\"champions\":".len();
        match extract_balanced_json_array(source, array_start) {
            Some(slice) => ArraySearch::Found(slice),
            None => ArraySearch::Incomplete(marker_idx),
        }
    }

    #[test]
    fn test_find_next_f_stops_early_and_handles_split_chunks_and_direct_html() {
        let push = |s: &str| {
            format!(
                r#"<script>self.__next_f.push([1,{}])</script>"#,
                serde_json::to_string(s).unwrap()
            )
        };

        // Skips irrelevant prefix chunk, finds target, stops before trailing chunks.
        let mut calls = 0usize;
        let html = format!(
            "{}{}{}",
            push(r#"0:["$","div",null,{"children":"irrelevant"}]"#),
            push(r#"1:{"champions":[{"key":"ahri","id":103}]}"#),
            push(r#"2:{"champions":[{"key":"should_not_be_reached","id":999}]}"#),
        );
        let res = find_next_f_json_array(
            &html,
            "\"champions\":[{\"key\":",
            r#"\"champions\":[{\"key\":"#,
            "champions",
            |src| {
                calls += 1;
                find_champions(src)
            },
        );
        assert!(matches!(res, NextFArrayResult::Found(ref s) if s == r#"[{"key":"ahri","id":103}]"#));
        assert_eq!(calls, 1, "irrelevant prefix and trailing chunks must not be decoded");

        // Handles both marker split and JSON array split across consecutive chunks.
        let split_html = format!(
            "{}{}{}",
            push(r#"prefix {"champ"#),
            push(r#"ions":[{"key":"lux","#),
            push(r#""id":99}]}"#),
        );
        let split_res = find_next_f_json_array(
            &split_html,
            "\"champions\":[{\"key\":",
            r#"\"champions\":[{\"key\":"#,
            "champions",
            find_champions,
        );
        assert!(matches!(split_res, NextFArrayResult::Found(ref s) if s == r#"[{"key":"lux","id":99}]"#));

        // Direct HTML fallback when no __next_f chunks exist.
        let raw_html = r#"<html>{"champions":[{"key":"jinx","id":222}]}</html>"#;
        let raw_res = find_next_f_json_array(
            raw_html,
            "\"champions\":[{\"key\":",
            r#"\"champions\":[{\"key\":"#,
            "champions",
            find_champions,
        );
        assert!(matches!(raw_res, NextFArrayResult::Found(ref s) if s == r#"[{"key":"jinx","id":222}]"#));
    }
}
