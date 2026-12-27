use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::time::Duration;

use super::super::ws_client::WsTopicDispatch;
use super::*;

#[tokio::test]
async fn test_actor_enqueue_from_non_tokio_thread_preserves_fifo_order() {
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();

    std::thread::spawn(move || {
        tx.send(LcuEventActorMsg::WsChampSelect {
            event_type: "Update".to_string(),
            data: serde_json::json!({ "championId": 103 }),
        })
        .unwrap();
        tx.send(LcuEventActorMsg::WsChampSelect {
            event_type: "Delete".to_string(),
            data: serde_json::Value::Null,
        })
        .unwrap();
    })
    .join()
    .expect("worker thread should enqueue without active Tokio TLS context");

    match rx.recv().await {
        Some(LcuEventActorMsg::WsChampSelect { event_type, .. }) => {
            assert_eq!(event_type, "Update");
        }
        _ => panic!("expected first FIFO event to be Update"),
    }
    match rx.recv().await {
        Some(LcuEventActorMsg::WsChampSelect { event_type, .. }) => {
            assert_eq!(event_type, "Delete");
        }
        _ => panic!("expected second FIFO event to be Delete"),
    }
}

#[tokio::test]
async fn test_fallback_poll_wait_wakes_immediately_on_in_progress_exit_and_entry() {
    let (conn_tx, mut conn_rx) = tokio::sync::watch::channel(true);
    let (in_prog_tx, mut in_prog_rx) = tokio::sync::watch::channel(true);

    // Leaving InProgress wakes the 20s sleep immediately to poll.
    let wake_exit = tokio::spawn(async move {
        tokio::task::yield_now().await;
        let _ = in_prog_tx.send(false);
        in_prog_tx
    });
    let exit_outcome = tokio::time::timeout(
        Duration::from_millis(250),
        wait_for_fallback_poll_trigger(Duration::from_secs(20), &mut conn_rx, &mut in_prog_rx),
    )
    .await
    .expect("leaving InProgress should cancel 20s sleep immediately");
    assert_eq!(exit_outcome, FallbackPollWaitOutcome::PollNow);
    let in_prog_tx = wake_exit.await.unwrap();

    // Entering InProgress recomputes backoff without triggering an early poll.
    let _ = in_prog_tx.send(true);
    let enter_outcome =
        wait_for_fallback_poll_trigger(Duration::from_secs(4), &mut conn_rx, &mut in_prog_rx).await;
    assert_eq!(enter_outcome, FallbackPollWaitOutcome::RecomputeDelay);

    // Reconnect signal triggers an immediate poll on next iteration.
    let _ = conn_tx.send(true);
    let reconnect_outcome =
        wait_for_fallback_poll_trigger(Duration::from_secs(20), &mut conn_rx, &mut in_prog_rx)
            .await;
    assert_eq!(reconnect_outcome, FallbackPollWaitOutcome::ReconnectImmediate);
}

#[tokio::test]
async fn test_build_ws_subscriptions_routes_owned_payloads_and_gates_missions_signals() {
    let (actor_tx, mut actor_rx) = tokio::sync::mpsc::unbounded_channel();
    let auto_mark_enabled = Arc::new(AtomicBool::new(false));
    let mission_triggers = Arc::new(AtomicUsize::new(0));

    let enabled_check = Arc::clone(&auto_mark_enabled);
    let triggers_cb = Arc::clone(&mission_triggers);
    let missions_signal = make_missions_signal_callback(
        move || enabled_check.load(Ordering::Acquire),
        move || {
            triggers_cb.fetch_add(1, Ordering::Relaxed);
        },
    );

    let dispatch = WsTopicDispatch::from_subscriptions(build_ws_subscriptions(
        &actor_tx,
        missions_signal,
    ));

    // All 6 mission/objective endpoints are signal-only and skip firing when disabled.
    let mission_endpoints = [
        crate::lcu_connector::OBJECTIVES_READY_ENDPOINT,
        crate::lcu_connector::LOL_OBJECTIVES_ENDPOINT,
        crate::lcu_connector::TFT_OBJECTIVES_ENDPOINT,
        crate::lcu_connector::JADE_OBJECTIVES_ENDPOINT,
        crate::lcu_connector::LOL_MISSIONS_ENDPOINT,
        crate::lcu_connector::LOL_MISSIONS_SERIES_ENDPOINT,
    ];
    for endpoint in mission_endpoints {
        let topic = endpoint_to_json_api_topic(endpoint);
        let raw = format!(r#"[8,"{topic}",{{unparsed_huge_payload"#);
        dispatch.dispatch_text_frame(&raw);
    }
    assert_eq!(mission_triggers.load(Ordering::Relaxed), 0);

    // Enabling auto-mark dispatches all 6 without parsing their JSON body.
    auto_mark_enabled.store(true, Ordering::Release);
    for endpoint in mission_endpoints {
        let topic = endpoint_to_json_api_topic(endpoint);
        let raw = format!(r#"[8,"{topic}",{{unparsed_huge_payload"#);
        dispatch.dispatch_text_frame(&raw);
    }
    assert_eq!(mission_triggers.load(Ordering::Relaxed), 6);

    // Payload topics deliver owned events into the FIFO actor channel.
    let cs_topic = endpoint_to_json_api_topic(crate::lcu_connector::CHAMP_SELECT_SESSION_ENDPOINT);
    dispatch.dispatch_text_frame(&format!(
        r#"[8,"{cs_topic}",{{"data":{{"championId":157}},"eventType":"Update"}}]"#
    ));
    let phase_topic = endpoint_to_json_api_topic(crate::lcu_connector::GAMEFLOW_PHASE_ENDPOINT);
    dispatch.dispatch_text_frame(&format!(
        r#"[8,"{phase_topic}",{{"data":" ChampSelect ","eventType":"Update"}}]"#
    ));
    let lobby_topic = endpoint_to_json_api_topic(crate::lcu_connector::LOBBY_ENDPOINT);
    dispatch.dispatch_text_frame(&format!(
        r#"[8,"{lobby_topic}",{{"data":{{"queueId":420}},"eventType":"Update"}}]"#
    ));

    match actor_rx.recv().await {
        Some(LcuEventActorMsg::WsChampSelect { event_type, data }) => {
            assert_eq!(event_type, "Update");
            assert_eq!(data, serde_json::json!({ "championId": 157 }));
        }
        _ => panic!("expected WsChampSelect"),
    }
    match actor_rx.recv().await {
        Some(LcuEventActorMsg::WsGameflowPhase { phase }) => {
            assert_eq!(phase, "ChampSelect");
        }
        _ => panic!("expected WsGameflowPhase"),
    }
    match actor_rx.recv().await {
        Some(LcuEventActorMsg::WsLobby { event_type, data }) => {
            assert_eq!(event_type, "Update");
            assert_eq!(data, serde_json::json!({ "queueId": 420 }));
        }
        _ => panic!("expected WsLobby"),
    }
}
