use std::net::{Ipv4Addr, SocketAddrV4};
use std::path::Path;

use http::HeaderValue;

use crate::storage::encode_base64_standard;

pub fn build_lcu_credentials(
    port: u16,
    auth_token: &str,
) -> Result<(SocketAddrV4, HeaderValue), String> {
    let raw_auth = format!("riot:{}", auth_token.trim());
    let encoded = format!("Basic {}", encode_base64_standard(raw_auth.as_bytes()));
    let auth_header = HeaderValue::from_str(&encoded)
        .map_err(|err| format!("Invalid LCU auth header: {}", err))?;
    let addr = SocketAddrV4::new(Ipv4Addr::LOCALHOST, port);
    Ok((addr, auth_header))
}

pub fn parse_lockfile_contents(contents: &str) -> Option<(u32, u16, String)> {
    let mut parts = contents.trim().split(':');
    let proc_name = parts.next()?.trim();
    if !proc_name.eq_ignore_ascii_case("LeagueClient")
        && !proc_name.eq_ignore_ascii_case("LeagueClientUx")
    {
        return None;
    }
    let pid = parts.next()?.trim().parse::<u32>().ok().filter(|&p| p > 0)?;
    let port = parts.next()?.trim().parse::<u16>().ok().filter(|&p| p > 0)?;
    let token = parts.next()?.trim();
    if token.is_empty() {
        return None;
    }
    Some((pid, port, token.to_string()))
}

pub fn extract_credentials_from_cmd(cmd: &[std::ffi::OsString]) -> Option<(u16, String)> {
    let mut port: Option<u16> = None;
    let mut token: Option<String> = None;

    for arg in cmd {
        let Some(s) = arg.to_str() else {
            continue;
        };
        if port.is_none()
            && let Some(raw_port) = s.strip_prefix("--app-port=")
        {
            port = raw_port.trim().parse::<u16>().ok().filter(|&p| p > 0);
        }
        if token.is_none()
            && let Some(raw_token) = s.strip_prefix("--remoting-auth-token=")
        {
            let trimmed = raw_token.trim();
            if !trimmed.is_empty() {
                token = Some(trimmed.to_string());
            }
        }
        if port.is_some() && token.is_some() {
            break;
        }
    }

    Some((port?, token?))
}

pub fn read_lockfile_credentials(path: &Path) -> Option<(u32, u16, String)> {
    let contents = std::fs::read_to_string(path).ok()?;
    parse_lockfile_contents(&contents)
}
