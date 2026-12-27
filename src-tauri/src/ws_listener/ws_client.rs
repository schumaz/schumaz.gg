mod stop_control;

use std::collections::HashMap;
use std::io::ErrorKind;
use std::net::{SocketAddr, TcpStream};
use std::sync::Arc;
use std::thread::JoinHandle;
use std::time::Duration;

use stop_control::WsStopControl;

use tungstenite::client::IntoClientRequest;
use tungstenite::stream::MaybeTlsStream;
use tungstenite::{Connector, Message, WebSocket};

use crate::lcu_connector::{
    get_cached_or_discover_lcu_credentials, invalidate_lcu_credentials, is_lcu_connected,
    lcu_tls_client_config,
};
use crate::logging;

const WS_CONNECT_TIMEOUT: Duration = Duration::from_secs(2);
const WS_HANDSHAKE_IO_TIMEOUT: Duration = Duration::from_secs(3);
const WS_READ_TIMEOUT: Duration = Duration::from_secs(30);
const WS_WRITE_TIMEOUT: Duration = Duration::from_secs(2);
const WS_RECONNECT_BACKOFF: Duration = Duration::from_millis(1500);
const WS_SLEEP_SLICE: Duration = Duration::from_millis(150);

type LcuWsStream = WebSocket<MaybeTlsStream<TcpStream>>;

pub(super) use super::ws_protocol::{
    LcuWsEvent, build_subscribe_frame, endpoint_to_json_api_topic, parse_lcu_ws_event,
    peek_wamp_event_topic,
};

pub(super) type WsSignalCallback = Arc<dyn Fn() + Send + Sync>;
pub(super) type WsPayloadCallback = Arc<dyn Fn(LcuWsEvent) + Send + Sync>;

pub(super) enum WsSubscriptionCallback {
    Signal(WsSignalCallback),
    Payload(WsPayloadCallback),
}

pub(super) struct WsTopicDispatch {
    topics: Vec<String>,
    signal_callbacks: HashMap<String, Vec<WsSignalCallback>>,
    payload_callbacks: HashMap<String, Vec<WsPayloadCallback>>,
}

impl WsTopicDispatch {
    pub(super) fn from_subscriptions(
        subscriptions: Vec<(String, WsSubscriptionCallback)>,
    ) -> Self {
        let mut topics = Vec::new();
        let mut signal_callbacks: HashMap<String, Vec<WsSignalCallback>> = HashMap::new();
        let mut payload_callbacks: HashMap<String, Vec<WsPayloadCallback>> = HashMap::new();

        for (topic, callback) in subscriptions {
            let already_registered =
                signal_callbacks.contains_key(&topic) || payload_callbacks.contains_key(&topic);
            if !already_registered {
                topics.push(topic.clone());
            }
            match callback {
                WsSubscriptionCallback::Signal(cb) => {
                    signal_callbacks.entry(topic).or_default().push(cb);
                }
                WsSubscriptionCallback::Payload(cb) => {
                    payload_callbacks.entry(topic).or_default().push(cb);
                }
            }
        }

        Self {
            topics,
            signal_callbacks,
            payload_callbacks,
        }
    }

    pub(super) fn dispatch_text_frame(&self, raw: &str) {
        let Some(topic) = peek_wamp_event_topic(raw) else {
            return;
        };

        if let Some(callbacks) = self.signal_callbacks.get(topic) {
            for cb in callbacks {
                cb();
            }
        }

        let Some(callbacks) = self.payload_callbacks.get(topic) else {
            return;
        };
        let Some(event) = parse_lcu_ws_event(raw) else {
            return;
        };

        if let Some((last, rest)) = callbacks.split_last() {
            for cb in rest {
                cb(event.clone());
            }
            last(event);
        }
    }
}

/// Handle to the dedicated LCU WebSocket listener thread.
pub(super) struct LcuWsHandle {
    stop_control: Arc<WsStopControl>,
    handle: JoinHandle<()>,
}

impl LcuWsHandle {
    pub(super) fn spawn(subscriptions: Vec<(String, WsSubscriptionCallback)>) -> Self {
        let stop_control = Arc::new(WsStopControl::new());
        let thread_control = Arc::clone(&stop_control);
        let handle = std::thread::spawn(move || {
            run_ws_loop(&thread_control, subscriptions);
        });
        Self {
            stop_control,
            handle,
        }
    }

    pub(super) fn abort(self) {
        self.stop_control.stop();
    }

    pub(super) fn is_finished(&self) -> bool {
        self.handle.is_finished()
    }
}

impl Drop for LcuWsHandle {
    fn drop(&mut self) {
        self.stop_control.stop();
    }
}

fn underlying_tcp_stream(stream: &LcuWsStream) -> Option<&TcpStream> {
    match stream.get_ref() {
        MaybeTlsStream::Rustls(tls_stream) => Some(&tls_stream.sock),
        MaybeTlsStream::Plain(tcp) => Some(tcp),
        _ => None,
    }
}

fn configure_socket_timeouts(
    stream: &LcuWsStream,
    read_timeout: Duration,
    write_timeout: Duration,
) -> Result<(), String> {
    if let Some(tcp) = underlying_tcp_stream(stream) {
        tcp.set_read_timeout(Some(read_timeout))
            .map_err(|err| format!("Failed to set WS read timeout: {err}"))?;
        tcp.set_write_timeout(Some(write_timeout))
            .map_err(|err| format!("Failed to set WS write timeout: {err}"))?;
    }
    Ok(())
}

fn connect_and_subscribe(
    tls_config: &Arc<rustls::ClientConfig>,
    topics: &[String],
    stop_control: &WsStopControl,
) -> Result<LcuWsStream, String> {
    if stop_control.is_stopped() {
        return Err("LCU WebSocket stopped before connect".to_string());
    }
    let creds = get_cached_or_discover_lcu_credentials()?;
    let ws_url = format!("wss://{}", creds.addr);
    let mut request = ws_url
        .into_client_request()
        .map_err(|err| format!("Invalid LCU WebSocket request: {err}"))?;
    request
        .headers_mut()
        .insert(http::header::AUTHORIZATION, creds.auth_header);

    let tcp = TcpStream::connect_timeout(&SocketAddr::V4(creds.addr), WS_CONNECT_TIMEOUT)
        .map_err(|err| format!("LCU WebSocket TCP connect failed: {err}"))?;
    let _ = tcp.set_read_timeout(Some(WS_HANDSHAKE_IO_TIMEOUT));
    let _ = tcp.set_write_timeout(Some(WS_HANDSHAKE_IO_TIMEOUT));

    let (mut stream, _) = tungstenite::client_tls_with_config(
        request,
        tcp,
        None,
        Some(Connector::Rustls(Arc::clone(tls_config))),
    )
    .map_err(|err| format!("LCU WebSocket TLS handshake failed: {err}"))?;

    configure_socket_timeouts(&stream, WS_READ_TIMEOUT, WS_WRITE_TIMEOUT)?;

    for topic in topics {
        let frame = build_subscribe_frame(topic);
        stream
            .send(Message::Text(frame.into()))
            .map_err(|err| format!("LCU WebSocket subscribe failed for {topic}: {err}"))?;
    }

    Ok(stream)
}

fn drive_connected_stream(
    stream: &mut LcuWsStream,
    stop_control: &WsStopControl,
    dispatch: &WsTopicDispatch,
) -> Result<(), String> {
    // Register the active socket for the exact lifetime of `drive_connected_stream`;
    // `_socket_guard` drops before this function returns, strictly before `stream` drops.
    let _socket_guard = match underlying_tcp_stream(stream) {
        Some(tcp) => match stop_control.register_socket(tcp) {
            Some(guard) => Some(guard),
            None => {
                let _ = stream.close(None);
                let _ = stream.flush();
                return Ok(());
            }
        },
        None => None,
    };

    loop {
        if stop_control.is_stopped() || !is_lcu_connected() {
            let _ = stream.close(None);
            let _ = stream.flush();
            return Ok(());
        }

        match stream.read() {
            Ok(Message::Text(text)) => dispatch.dispatch_text_frame(text.as_str()),
            Ok(Message::Binary(bytes)) => {
                if let Ok(text) = std::str::from_utf8(&bytes) {
                    dispatch.dispatch_text_frame(text);
                }
            }
            Ok(Message::Ping(_)) => {
                // Tungstenite automatically queues the Pong frame; flush eagerly without duplicating.
                let _ = stream.flush();
            }
            Ok(Message::Pong(_) | Message::Frame(_)) => {}
            Ok(Message::Close(_)) => return Err("LCU WebSocket closed by peer".to_string()),
            Err(tungstenite::Error::Io(ref io_err))
                if matches!(io_err.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut) => {}
            Err(err) => {
                if stop_control.is_stopped() || !is_lcu_connected() {
                    return Ok(());
                }
                return Err(format!("LCU WebSocket read error: {err}"));
            }
        }
    }
}

fn run_ws_loop(stop_control: &WsStopControl, subscriptions: Vec<(String, WsSubscriptionCallback)>) {
    let tls_config = match lcu_tls_client_config() {
        Ok(cfg) => cfg,
        Err(err) => {
            logging::log_warn(
                "ws.listener",
                format!("event=ws_tls_init_failed err={err}"),
            );
            return;
        }
    };

    let dispatch = WsTopicDispatch::from_subscriptions(subscriptions);

    while !stop_control.is_stopped() {
        if !is_lcu_connected() {
            logging::log_info("ws.listener", "event=ws_stopped reason=lcu_disconnected");
            break;
        }

        match connect_and_subscribe(&tls_config, &dispatch.topics, stop_control) {
            Ok(mut stream) => {
                logging::log_info("ws.listener", "event=ws_connected");
                if let Err(err) = drive_connected_stream(&mut stream, stop_control, &dispatch) {
                    if stop_control.is_stopped() || !is_lcu_connected() {
                        logging::log_info("ws.listener", "event=ws_stopped reason=lcu_disconnected");
                        break;
                    }
                    invalidate_lcu_credentials();
                    logging::log_warn(
                        "ws.listener",
                        format!("event=ws_reconnect_scheduled err={err}"),
                    );
                    stop_control.sleep_interruptible(WS_RECONNECT_BACKOFF);
                } else if stop_control.is_stopped() || !is_lcu_connected() {
                    logging::log_info("ws.listener", "event=ws_stopped reason=lcu_disconnected");
                    break;
                }
            }
            Err(err) => {
                if stop_control.is_stopped() || !is_lcu_connected() {
                    logging::log_info("ws.listener", "event=ws_stopped reason=lcu_disconnected");
                    break;
                }
                invalidate_lcu_credentials();
                logging::log_warn(
                    "ws.listener",
                    format!("event=ws_reconnect_scheduled err={err}"),
                );
                stop_control.sleep_interruptible(WS_RECONNECT_BACKOFF);
            }
        }
    }
}

#[cfg(test)]
#[path = "ws_client_tests.rs"]
mod tests;
