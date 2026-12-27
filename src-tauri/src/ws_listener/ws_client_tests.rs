use std::io::Read;
use std::net::TcpListener;
use std::sync::Mutex;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Instant;

use super::*;

#[test]
fn test_sleep_interruptible_exits_immediately_when_stopped() {
    let control = WsStopControl::new();
    control.stop();
    let started = Instant::now();
    control.sleep_interruptible(Duration::from_secs(5));
    assert!(started.elapsed() < Duration::from_millis(100));
}

#[test]
fn test_stop_control_shutdown_unblocks_long_tcp_read_immediately() {
    assert!(WS_READ_TIMEOUT >= Duration::from_secs(15));

    let listener = TcpListener::bind("127.0.0.1:0").expect("loopback listener should bind");
    let addr = listener.local_addr().unwrap();
    let mut client = TcpStream::connect(addr).expect("loopback client should connect");
    let (_server, _) = listener.accept().expect("loopback server should accept");
    client
        .set_read_timeout(Some(WS_READ_TIMEOUT))
        .expect("read timeout should be configurable");

    // Ensure the guard is dropped before `client` inside the reader thread (matching production).
    let control = Arc::new(WsStopControl::new());
    let reader_control = Arc::clone(&control);
    let reader = std::thread::spawn(move || {
        let _guard = reader_control
            .register_socket(&client)
            .expect("active control should register cloned socket");
        let mut buf = [0u8; 16];
        let _ = client.read(&mut buf);
    });

    std::thread::sleep(Duration::from_millis(25));
    let started = Instant::now();
    control.stop();
    reader.join().expect("reader thread should exit cleanly");

    assert!(
        started.elapsed() < Duration::from_secs(1),
        "stop() should unblock a 30s read immediately (took {:?})",
        started.elapsed()
    );

    // Stopping after registration but before `read()` also returns immediately via shutdown(Both).
    let control_pre_read = WsStopControl::new();
    let mut client_pre = TcpStream::connect(addr).expect("pre-read client should connect");
    let (_server_pre, _) = listener.accept().expect("pre-read accept should succeed");
    client_pre
        .set_read_timeout(Some(WS_READ_TIMEOUT))
        .expect("read timeout should be configurable");
    let guard_pre = control_pre_read
        .register_socket(&client_pre)
        .expect("should register before stop");
    control_pre_read.stop();
    let started_pre = Instant::now();
    let mut buf = [0u8; 16];
    let _ = client_pre.read(&mut buf);
    drop(guard_pre);
    assert!(
        started_pre.elapsed() < Duration::from_secs(1),
        "shutdown(Shutdown::Both) should fail subsequent read immediately"
    );

    // Stopping before register_socket rejects registration immediately (no stop/connect race).
    let client2 = TcpStream::connect(addr).expect("second loopback client should connect");
    let _server2 = listener.accept().expect("second accept should succeed");
    assert!(control.register_socket(&client2).is_none());
}

#[test]
fn test_dispatch_signal_topic_skips_json_parse_and_deduplicates_topics() {
    let hits = Arc::new(AtomicUsize::new(0));
    let hits_a = Arc::clone(&hits);
    let hits_b = Arc::clone(&hits);
    let topic = "OnJsonApiEvent_lol-missions_v1_missions".to_string();

    let dispatch = WsTopicDispatch::from_subscriptions(vec![
        (
            topic.clone(),
            WsSubscriptionCallback::Signal(Arc::new(move || {
                hits_a.fetch_add(1, Ordering::Relaxed);
            })),
        ),
        (
            topic.clone(),
            WsSubscriptionCallback::Signal(Arc::new(move || {
                hits_b.fetch_add(1, Ordering::Relaxed);
            })),
        ),
    ]);

    assert_eq!(dispatch.topics, vec![topic]);
    // Body is intentionally non-JSON to prove signal-only topics never invoke serde_json.
    dispatch.dispatch_text_frame(r#"[8,"OnJsonApiEvent_lol-missions_v1_missions",{unparsed"#);
    dispatch.dispatch_text_frame(r#"[8,"OnJsonApiEvent_other",{"eventType":"Update"}]"#);
    dispatch.dispatch_text_frame(r#"[0,"wamp",1,null]"#);

    assert_eq!(hits.load(Ordering::Relaxed), 2);
}

#[test]
fn test_dispatch_payload_topic_delivers_owned_event_and_skips_invalid_body() {
    let received: Arc<Mutex<Vec<LcuWsEvent>>> = Arc::new(Mutex::new(Vec::new()));
    let received_cb = Arc::clone(&received);
    let topic = "OnJsonApiEvent_lol-champ-select_v1_session".to_string();

    let dispatch = WsTopicDispatch::from_subscriptions(vec![(
        topic,
        WsSubscriptionCallback::Payload(Arc::new(move |event: LcuWsEvent| {
            received_cb.lock().unwrap().push(event);
        })),
    )]);

    dispatch.dispatch_text_frame(
        r#"[8,"OnJsonApiEvent_lol-champ-select_v1_session",{"data":{"localPlayerCellId":3},"eventType":"Update","uri":"/lol-champ-select/v1/session"}]"#,
    );
    dispatch.dispatch_text_frame(
        r#"[8,"OnJsonApiEvent_lol-champ-select_v1_session",{invalid json"#,
    );

    let events = received.lock().unwrap();
    assert_eq!(events.len(), 1);
    assert_eq!(events[0].topic, "OnJsonApiEvent_lol-champ-select_v1_session");
    assert_eq!(events[0].event_type, "Update");
    assert_eq!(events[0].data, serde_json::json!({ "localPlayerCellId": 3 }));
}
