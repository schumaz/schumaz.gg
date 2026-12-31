use super::*;

#[test]
fn test_redacts_basic_auth_and_authorization_headers() {
    let input = "req failed Authorization: Basic cmlvdDpzZWNyZXRUb2tlbg==, retry=1";
    let clean = sanitize_log_message(input);
    assert!(!clean.contains("cmlvdDpzZWNyZXRUb2tlbg=="));
    assert!(clean.contains("Authorization: <redacted>"));
    assert!(clean.contains("retry=1"));

    let bare_basic = sanitize_log_message("header=Basic cmlvdDphYmMxMjM0NTY=");
    assert_eq!(bare_basic, "header=Basic <redacted>");

    let bearer = sanitize_log_message("authorization: Bearer eyJhbGciOiJIUzI1NiJ9.secret\nnext=ok");
    assert!(!bearer.contains("eyJhbGci"));
    assert!(bearer.contains("Authorization: <redacted>"));
    assert!(bearer.contains("\\nnext=ok"));
}

#[test]
fn test_redacts_lcu_cli_flags_and_riot_user_token() {
    let cmd = "cmd --app-port=54321 --remoting-auth-token=SuperSecret_999 riot:AnotherSecret@host";
    let clean = sanitize_log_message(cmd);
    assert!(!clean.contains("54321"));
    assert!(!clean.contains("SuperSecret_999"));
    assert!(!clean.contains("AnotherSecret"));
    assert!(clean.contains("--app-port=<redacted>"));
    assert!(clean.contains("--remoting-auth-token=<redacted>"));
    assert!(clean.contains("riot:<redacted>@host"));
}

#[test]
fn test_redacts_lockfile_tuples_and_local_endpoints() {
    let raw = "lockfile=LeagueClient:12345:61234:mySecretToken_abc:https addr=https://127.0.0.1:61234/lol alt=http://localhost:2999/live";
    let clean = sanitize_log_message(raw);
    assert!(!clean.contains("mySecretToken_abc"));
    assert!(!clean.contains("61234"));
    assert!(!clean.contains("2999"));
    assert!(clean.contains("lockfile=<redacted_lockfile>"));
    assert!(clean.contains("127.0.0.1:<redacted>/lol"));
    assert!(clean.contains("localhost:<redacted>/live"));

    let riot_client_lf = sanitize_log_message("Riot Client:999:55111:tok_XYZ:https");
    assert_eq!(riot_client_lf, "<redacted_lockfile>");
}

#[test]
fn test_redacts_windows_user_paths_preserving_structure() {
    let raw = r"io error at C:\Users\Alice\AppData\Local\schumazgg\Logs\schumazgg.log and D:/users/Bob/file.txt";
    let clean = sanitize_log_message(raw);
    assert!(!clean.contains("Alice"));
    assert!(!clean.contains("Bob"));
    assert!(clean.contains(r"C:\Users\<redacted>\AppData\Local\schumazgg\Logs\schumazgg.log"));
    assert!(clean.contains("D:/Users/<redacted>/file.txt"));
}

#[test]
fn test_redacts_windows_user_paths_with_spaces_without_swallowing_siblings() {
    let raw = r#"io error at C:\Users\John Doe\AppData\Local\schumazgg\Logs\schumazgg.log and "D:/users/Mary Jane/file.txt" path=C:\Users\Alice next=ok"#;
    let clean = sanitize_log_message(raw);
    assert!(!clean.contains("John"));
    assert!(!clean.contains("Doe"));
    assert!(!clean.contains("Mary"));
    assert!(!clean.contains("Jane"));
    assert!(!clean.contains("Alice"));
    assert!(clean.contains(r"C:\Users\<redacted>\AppData\Local\schumazgg\Logs\schumazgg.log"));
    assert!(clean.contains(r#""D:/Users/<redacted>/file.txt""#));
    assert!(clean.contains(r"path=C:\Users\<redacted> next=ok"));

    let quoted = sanitize_log_message(r#"dir="C:\Users\John Doe""#);
    assert_eq!(quoted, r#"dir="C:\Users\<redacted>""#);
}

#[test]
fn test_escapes_crlf_log_injection_and_truncates_to_512_bytes() {
    let injected = "event=ok\r\n2026-01-01T00:00:00.000Z ERROR [fake] spoofed=true\x07";
    let clean = sanitize_log_message(injected);
    assert!(!clean.contains('\r'));
    assert!(!clean.contains('\n'));
    assert!(!clean.contains('\x07'));
    assert!(clean.contains("\\r\\n2026-01-01T00:00:00.000Z"));

    // Multi-byte UTF-8 truncation must stay within 512 bytes on a valid char boundary.
    let long_utf8 = "é".repeat(400);
    let truncated = sanitize_log_message(&long_utf8);
    assert!(truncated.len() <= MAX_LOG_MESSAGE_BYTES);
    assert!(truncated.ends_with("..."));
    assert!(std::str::from_utf8(truncated.as_bytes()).is_ok());
}

#[test]
fn test_redacts_external_provider_domains_without_affecting_official_cdns() {
    let raw = "err sending request for url (https://mcp-api.op.gg/mcp?q=1): host=lol-api-champion.op.gg:443/api alt=http://op.gg/pt/lol brand=OP.GG trailing=op.gg.";
    let clean = sanitize_log_message(raw);
    assert!(!clean.to_ascii_lowercase().contains("op.gg"));
    assert!(clean.contains("url (<redacted_provider>):"));
    assert!(clean.contains("host=<redacted_provider>"));
    assert!(clean.contains("alt=<redacted_provider>"));
    assert!(clean.contains("brand=<redacted_provider>"));
    assert!(clean.contains("trailing=<redacted_provider>."));

    let allowed = "app=schumaz.gg ddragon=https://ddragon.leagueoflegends.com/cdn/16.22.1/img/champion/Ahri.png cdr=https://raw.communitydragon.org/latest/augments.json other=shop.gg";
    assert_eq!(sanitize_log_message(allowed), allowed);
}

#[test]
fn test_sanitize_into_preserves_prefix_and_handles_exact_truncation_boundaries() {
    // Exact limit with trailing dropped control char must not trigger ellipsis truncation.
    let mut exact = String::from("PREFIX:");
    sanitize_into("abcde\x07", &mut exact, 5);
    assert_eq!(exact, "PREFIX:abcde");

    // Overflowing into a redacted replacement keeps prefix and caps at max_bytes with "...".
    let mut mid_redaction = String::from("PREFIX:");
    sanitize_into("ok Authorization: Bearer secret123", &mut mid_redaction, 12);
    assert_eq!(mid_redaction, "PREFIX:ok Author...");

    // Tiny max_bytes <= 3 still preserves prefix and caps suffix length.
    let mut tiny = String::from("PREFIX:");
    sanitize_into("abcdef", &mut tiny, 2);
    assert_eq!(tiny, "PREFIX:..");
}
