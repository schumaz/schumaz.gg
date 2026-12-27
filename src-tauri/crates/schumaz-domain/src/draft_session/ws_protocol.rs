use serde::Deserialize;

/// Parsed LCU WebSocket event emitted for `OnJsonApiEvent_*` subscriptions.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LcuWsEvent {
    pub topic: String,
    pub event_type: String,
    pub data: serde_json::Value,
}

#[derive(Deserialize)]
struct WsEventEnvelope {
    #[serde(rename = "eventType")]
    event_type: String,
    #[serde(default)]
    data: serde_json::Value,
}

fn strip_json_ws(input: &str) -> &str {
    input.trim_start_matches([' ', '\t', '\n', '\r'])
}

/// Converts an LCU REST endpoint (e.g. `/lol-champ-select/v1/session`) into its WAMP topic.
pub fn endpoint_to_json_api_topic(endpoint: &str) -> String {
    let trimmed = endpoint.trim_start_matches('/').replace('/', "_");
    format!("OnJsonApiEvent_{trimmed}")
}

/// Builds the WAMP v1 `[5, "<topic>"]` subscribe frame expected by LCU.
pub fn build_subscribe_frame(topic: &str) -> String {
    serde_json::json!([5, topic]).to_string()
}

/// Zero-allocation pre-parser that extracts the WAMP topic from an opcode 8
/// (`[8, "<topic>", ...]`) event frame before any JSON deserialization.
///
/// Returns `None` for non-event frames, malformed prefixes, empty topics, or
/// topics containing JSON escapes/control bytes that cannot be borrowed as-is.
pub fn peek_wamp_event_topic(raw: &str) -> Option<&str> {
    let rest = strip_json_ws(raw).strip_prefix('[')?;
    let rest = strip_json_ws(rest).strip_prefix('8')?;
    let rest = strip_json_ws(rest).strip_prefix(',')?;
    let rest = strip_json_ws(rest).strip_prefix('"')?;

    let bytes = rest.as_bytes();
    let mut end = 0;
    while end < bytes.len() {
        match bytes[end] {
            b'"' => break,
            b'\\' | 0x00..=0x1F => return None,
            _ => end += 1,
        }
    }
    if end == 0 || end >= bytes.len() {
        return None;
    }

    let topic = &rest[..end];
    let after_quote = &rest[end + 1..];
    let after_comma = strip_json_ws(after_quote).strip_prefix(',')?;
    if strip_json_ws(after_comma).is_empty() {
        return None;
    }

    Some(topic)
}

/// Parses an LCU WAMP `[8, "<topic>", { data, eventType, uri }]` text payload
/// directly into an owned [`LcuWsEvent`] without cloning the event data.
pub fn parse_lcu_ws_event(raw: &str) -> Option<LcuWsEvent> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }

    let (opcode, topic, envelope): (u8, String, WsEventEnvelope) =
        serde_json::from_str(trimmed).ok()?;
    if opcode != 8 || topic.is_empty() {
        return None;
    }

    Some(LcuWsEvent {
        topic,
        event_type: envelope.event_type,
        data: envelope.data,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_endpoint_to_json_api_topic_and_subscribe_frame() {
        assert_eq!(
            endpoint_to_json_api_topic("/lol-champ-select/v1/session"),
            "OnJsonApiEvent_lol-champ-select_v1_session"
        );
        assert_eq!(
            endpoint_to_json_api_topic("/lol-gameflow/v1/gameflow-phase"),
            "OnJsonApiEvent_lol-gameflow_v1_gameflow-phase"
        );
        assert_eq!(
            endpoint_to_json_api_topic("/lol-lobby/v2/lobby"),
            "OnJsonApiEvent_lol-lobby_v2_lobby"
        );
        assert_eq!(
            build_subscribe_frame("OnJsonApiEvent_lol-lobby_v2_lobby"),
            r#"[5,"OnJsonApiEvent_lol-lobby_v2_lobby"]"#
        );
    }

    #[test]
    fn test_peek_wamp_event_topic_valid_and_rejected_frames() {
        let compact = r#"[8,"OnJsonApiEvent_lol-missions_v1_missions",{"data":[1,2,3],"eventType":"Update"}]"#;
        let topic = peek_wamp_event_topic(compact).expect("compact opcode 8 frame should peek");
        assert_eq!(topic, "OnJsonApiEvent_lol-missions_v1_missions");
        assert!(compact.as_bytes().as_ptr_range().contains(&topic.as_ptr()));

        let spaced = " \n\t[ 8 , \"OnJsonApiEvent_lol-lobby_v2_lobby\" , { \"data\": null } ] ";
        assert_eq!(
            peek_wamp_event_topic(spaced),
            Some("OnJsonApiEvent_lol-lobby_v2_lobby")
        );

        assert!(peek_wamp_event_topic("").is_none());
        assert!(peek_wamp_event_topic(r#"[0,"wamp",1,null]"#).is_none());
        assert!(peek_wamp_event_topic(r#"[5,"OnJsonApiEvent_x"]"#).is_none());
        assert!(peek_wamp_event_topic(r#"[80,"OnJsonApiEvent_x",{}]"#).is_none());
        assert!(peek_wamp_event_topic(r#"[8.0,"OnJsonApiEvent_x",{}]"#).is_none());
        assert!(peek_wamp_event_topic(r#"[8,"OnJsonApiEvent_x"]"#).is_none());
        assert!(peek_wamp_event_topic(r#"[8,"OnJsonApiEvent_x",   "#).is_none());
        assert!(peek_wamp_event_topic(r#"[8,"",{}]"#).is_none());
        assert!(peek_wamp_event_topic(r#"[8,"OnJsonApiEvent_unclosed"#).is_none());
        assert!(peek_wamp_event_topic(r#"[8,"OnJsonApiEvent_\"escaped\"",{}]"#).is_none());
        assert!(peek_wamp_event_topic("[8,\"OnJsonApiEvent_\nctrl\",{}]").is_none());
        assert!(peek_wamp_event_topic(r#"[8,123,{}]"#).is_none());
        assert!(peek_wamp_event_topic("{not json").is_none());
    }

    #[test]
    fn test_parse_lcu_ws_event_valid_and_ignored_frames() {
        let valid = r#"[8,"OnJsonApiEvent_lol-gameflow_v1_gameflow-phase",{"data":"ChampSelect","eventType":"Update","uri":"/lol-gameflow/v1/gameflow-phase"}]"#;
        let parsed = parse_lcu_ws_event(valid).expect("valid opcode 8 event should parse");
        assert_eq!(parsed.topic, "OnJsonApiEvent_lol-gameflow_v1_gameflow-phase");
        assert_eq!(parsed.event_type, "Update");
        assert_eq!(parsed.data, serde_json::json!("ChampSelect"));

        let missing_data = r#"[8,"OnJsonApiEvent_lol-champ-select_v1_session",{"eventType":"Delete","uri":"/lol-champ-select/v1/session"}]"#;
        let deleted = parse_lcu_ws_event(missing_data).expect("missing data should default to null");
        assert_eq!(deleted.topic, "OnJsonApiEvent_lol-champ-select_v1_session");
        assert_eq!(deleted.event_type, "Delete");
        assert_eq!(deleted.data, serde_json::Value::Null);

        assert!(parse_lcu_ws_event("").is_none());
        assert!(parse_lcu_ws_event(r#"[0,"wamp",1,null]"#).is_none());
        assert!(
            parse_lcu_ws_event(r#"[7,"OnJsonApiEvent_x",{"eventType":"Update","data":{}}]"#)
                .is_none()
        );
        assert!(parse_lcu_ws_event(r#"[8,"",{"eventType":"Update","data":{}}]"#).is_none());
        assert!(parse_lcu_ws_event("{not json").is_none());
        assert!(parse_lcu_ws_event(r#"[8,"OnJsonApiEvent_x",{"data":{}}]"#).is_none());
        assert!(
            parse_lcu_ws_event(r#"[8,"OnJsonApiEvent_x",{"eventType":null,"data":{}}]"#).is_none()
        );
    }
}
