use std::net::{Shutdown, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Condvar, Mutex};
use std::time::{Duration, Instant};

use crate::lcu_connector::is_lcu_connected;

use super::WS_SLEEP_SLICE;

#[cfg(windows)]
use std::os::windows::io::{AsRawSocket, RawSocket};

#[cfg(windows)]
unsafe extern "system" {
    fn CancelIoEx(h_file: *mut std::ffi::c_void, lp_overlapped: *const std::ffi::c_void) -> i32;
}

#[derive(Default)]
struct WsStopState {
    stopped: bool,
    active_socket: Option<TcpStream>,
    #[cfg(windows)]
    active_raw_socket: Option<RawSocket>,
}

/// Coordinates immediate shutdown of the WS thread by storing a cloned `TcpStream`
/// handle (plus the active raw socket handle on Windows for `CancelIoEx`) so `abort()`
/// and LCU disconnect unblock a long `WS_READ_TIMEOUT` immediately.
pub(super) struct WsStopControl {
    stop_flag: AtomicBool,
    state: Mutex<WsStopState>,
    wake_cv: Condvar,
}

pub(super) struct SocketRegistrationGuard<'a> {
    control: &'a WsStopControl,
}

impl Drop for SocketRegistrationGuard<'_> {
    fn drop(&mut self) {
        self.control.clear_socket();
    }
}

impl WsStopControl {
    pub(super) fn new() -> Self {
        Self {
            stop_flag: AtomicBool::new(false),
            state: Mutex::new(WsStopState::default()),
            wake_cv: Condvar::new(),
        }
    }

    pub(super) fn is_stopped(&self) -> bool {
        self.stop_flag.load(Ordering::Acquire)
    }

    pub(super) fn stop(&self) {
        self.stop_flag.store(true, Ordering::Release);
        let socket_to_shutdown = self.state.lock().ok().and_then(|mut guard| {
            guard.stopped = true;
            #[cfg(windows)]
            if let Some(raw_socket) = guard.active_raw_socket.take() {
                // SAFETY: `active_raw_socket` is registered only while the owning `TcpStream`
                // lives on the reader thread and is cleared under this mutex by
                // `SocketRegistrationGuard::drop` before that `TcpStream` can be dropped.
                unsafe {
                    let _ = CancelIoEx(raw_socket as usize as *mut std::ffi::c_void, std::ptr::null());
                }
            }
            guard.active_socket.take()
        });
        self.wake_cv.notify_all();
        if let Some(sock) = socket_to_shutdown {
            let _ = sock.shutdown(Shutdown::Both);
        }
    }

    /// Registers `stream` for immediate wakeup on `stop()`.
    ///
    /// Callers must ensure the returned [`SocketRegistrationGuard`] is dropped before
    /// `stream` is dropped so the socket handle cannot be closed while registered.
    pub(super) fn register_socket(&self, stream: &TcpStream) -> Option<SocketRegistrationGuard<'_>> {
        let cloned = stream.try_clone().ok();
        #[cfg(windows)]
        let raw_socket = stream.as_raw_socket();

        let Ok(mut guard) = self.state.lock() else {
            return (!self.is_stopped()).then_some(SocketRegistrationGuard { control: self });
        };
        if guard.stopped || self.stop_flag.load(Ordering::Acquire) {
            drop(guard);
            let _ = stream.shutdown(Shutdown::Both);
            return None;
        }
        guard.active_socket = cloned;
        #[cfg(windows)]
        {
            guard.active_raw_socket = Some(raw_socket);
        }
        Some(SocketRegistrationGuard { control: self })
    }

    fn clear_socket(&self) {
        if let Ok(mut guard) = self.state.lock() {
            guard.active_socket = None;
            #[cfg(windows)]
            {
                guard.active_raw_socket = None;
            }
        }
    }

    pub(super) fn sleep_interruptible(&self, total: Duration) {
        let deadline = Instant::now() + total;
        let Ok(mut guard) = self.state.lock() else {
            return;
        };
        while !guard.stopped && !self.stop_flag.load(Ordering::Acquire) && is_lcu_connected() {
            let Some(remaining) = deadline.checked_duration_since(Instant::now()) else {
                break;
            };
            let Ok((next_guard, _)) = self
                .wake_cv
                .wait_timeout(guard, remaining.min(WS_SLEEP_SLICE))
            else {
                break;
            };
            guard = next_guard;
        }
    }
}
