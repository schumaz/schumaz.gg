const ALLOWED_ASSET_PREFIXES: [&str; 2] = [
    "https://ddragon.leagueoflegends.com/",
    "https://raw.communitydragon.org/",
];

const B64_STD_ALPHABET: &[u8; 64] =
    b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const B64_URL_ALPHABET: &[u8; 64] =
    b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

fn encode_base64_with(input: &[u8], alphabet: &[u8; 64], padded: bool) -> String {
    let cap = if padded {
        input.len().div_ceil(3) * 4
    } else {
        (input.len() * 4).div_ceil(3)
    };
    let mut out = String::with_capacity(cap);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = chunk.get(1).copied().unwrap_or(0) as u32;
        let b2 = chunk.get(2).copied().unwrap_or(0) as u32;
        let triple = (b0 << 16) | (b1 << 8) | b2;

        out.push(alphabet[((triple >> 18) & 0x3F) as usize] as char);
        out.push(alphabet[((triple >> 12) & 0x3F) as usize] as char);
        if chunk.len() > 1 {
            out.push(alphabet[((triple >> 6) & 0x3F) as usize] as char);
        } else if padded {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(alphabet[(triple & 0x3F) as usize] as char);
        } else if padded {
            out.push('=');
        }
    }
    out
}

/// Encodes `input` as standard padded Base64 (`+`, `/`, `=`).
pub(crate) fn encode_base64_standard(input: &[u8]) -> String {
    encode_base64_with(input, B64_STD_ALPHABET, true)
}

/// Encodes `input` as unpadded URL-safe Base64 (`-`, `_`).
pub fn encode_base64_url(input: &[u8]) -> String {
    encode_base64_with(input, B64_URL_ALPHABET, false)
}

fn decode_b64_char(c: u8) -> Option<u8> {
    match c {
        b'A'..=b'Z' => Some(c - b'A'),
        b'a'..=b'z' => Some(c - b'a' + 26),
        b'0'..=b'9' => Some(c - b'0' + 52),
        b'-' | b'+' => Some(62),
        b'_' | b'/' => Some(63),
        _ => None,
    }
}

pub fn decode_base64_url(input: &str) -> Option<Vec<u8>> {
    let trimmed = input.trim_end_matches('=');
    let bytes = trimmed.as_bytes();
    if bytes.is_empty() || bytes.len() % 4 == 1 {
        return None;
    }

    let mut out = Vec::with_capacity((bytes.len() * 3) / 4);
    let mut i = 0;
    while i < bytes.len() {
        let v0 = decode_b64_char(bytes[i])?;
        let v1 = decode_b64_char(*bytes.get(i + 1)?)?;
        out.push((v0 << 2) | (v1 >> 4));

        if let Some(&c2) = bytes.get(i + 2) {
            let v2 = decode_b64_char(c2)?;
            out.push((v1 << 4) | (v2 >> 2));
            if let Some(&c3) = bytes.get(i + 3) {
                let v3 = decode_b64_char(c3)?;
                out.push((v2 << 6) | v3);
            }
        }
        i += 4;
    }
    Some(out)
}

pub fn is_allowed_asset_url(url: &str) -> bool {
    let trimmed = url.trim();
    ALLOWED_ASSET_PREFIXES
        .iter()
        .any(|prefix| trimmed.starts_with(prefix))
}

pub fn extract_asset_extension(url: &str) -> &'static str {
    let without_query = url.split('?').next().unwrap_or(url);
    let without_frag = without_query.split('#').next().unwrap_or(without_query);
    let ext = without_frag
        .rsplit('.')
        .next()
        .unwrap_or("")
        .to_ascii_lowercase();
    match ext.as_str() {
        "png" => "png",
        "jpg" => "jpg",
        "jpeg" => "jpeg",
        "webp" => "webp",
        "svg" => "svg",
        "gif" => "gif",
        _ => "bin",
    }
}

pub fn encode_asset_segment(url: &str) -> String {
    let ext = extract_asset_extension(url);
    let b64 = encode_base64_url(url.as_bytes());
    format!("v1_{b64}.{ext}")
}

pub fn decode_asset_request_segment(raw_path: &str) -> Option<String> {
    let clean = raw_path
        .trim()
        .trim_start_matches('/')
        .split('?')
        .next()?
        .split('#')
        .next()?;

    // Grab the first path segment if any trailing path exists
    let segment = clean.split('/').next()?;
    let rest = segment.strip_prefix("v1_")?;
    let b64_part = match rest.rsplit_once('.') {
        Some((b64, _ext)) => b64,
        None => rest,
    };

    let bytes = decode_base64_url(b64_part)?;
    String::from_utf8(bytes).ok()
}

pub fn mime_type_for_ext_or_bytes(ext: &str, bytes: &[u8]) -> &'static str {
    match ext.to_ascii_lowercase().as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        "gif" => "image/gif",
        _ => {
            if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
                "image/png"
            } else if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
                "image/jpeg"
            } else if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
                "image/webp"
            } else if bytes.starts_with(b"GIF8") {
                "image/gif"
            } else if bytes
                .windows(4)
                .take(64)
                .any(|w| w.eq_ignore_ascii_case(b"<svg"))
            {
                "image/svg+xml"
            } else {
                "application/octet-stream"
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_asset_segment_roundtrip_and_allowlist() {
        let url = "https://ddragon.leagueoflegends.com/cdn/img/champion/splash/Ahri_27.jpg?v=1";
        let seg = encode_asset_segment(url);
        assert!(seg.starts_with("v1_"));
        assert!(seg.ends_with(".jpg"));
        assert!(!seg.contains('/'));

        let decoded = decode_asset_request_segment(&format!("/{seg}")).unwrap();
        assert_eq!(decoded, url);

        assert!(is_allowed_asset_url(url));
        assert!(is_allowed_asset_url(
            "https://raw.communitydragon.org/latest/plugins/rcp-fe-lol-shared-components/global/default/images/emerald.png"
        ));
        assert!(!is_allowed_asset_url(
            "https://opgg-static.akamaized.net/meta/images/lol/latest/perk/8112.png"
        ));
        assert!(!is_allowed_asset_url(
            "https://evil.example.com/payload.png"
        ));
        assert!(!is_allowed_asset_url("file:///C:/Windows/win.ini"));
    }

    #[test]
    fn test_base64_encoders_handle_padding_and_alphabets() {
        assert_eq!(encode_base64_standard(b""), "");
        assert_eq!(encode_base64_standard(b"f"), "Zg==");
        assert_eq!(encode_base64_standard(b"fo"), "Zm8=");
        assert_eq!(encode_base64_standard(b"foo"), "Zm9v");
        assert_eq!(encode_base64_standard(&[0xfb, 0xff, 0xbf]), "+/+/");

        assert_eq!(encode_base64_url(b""), "");
        assert_eq!(encode_base64_url(b"f"), "Zg");
        assert_eq!(encode_base64_url(b"fo"), "Zm8");
        assert_eq!(encode_base64_url(b"foo"), "Zm9v");
        assert_eq!(encode_base64_url(&[0xfb, 0xff, 0xbf]), "-_-_");
        assert_eq!(
            decode_base64_url(&encode_base64_url(&[0xfb, 0xff, 0xbf, 0x00, 0x01])),
            Some(vec![0xfb, 0xff, 0xbf, 0x00, 0x01])
        );
    }
}
