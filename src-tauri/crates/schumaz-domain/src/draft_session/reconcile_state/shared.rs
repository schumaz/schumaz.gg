use std::sync::atomic::{AtomicBool, AtomicI32, Ordering};
use std::sync::{Arc, OnceLock};

use super::ChampSelectSessionState;
use crate::draft_session::coordinator::ChampSelectCoordinator;

static SHARED_SESSION_STATE: OnceLock<Arc<tokio::sync::Mutex<ChampSelectSessionState>>> =
    OnceLock::new();
static RECONCILE_SERIALIZE_LOCK: OnceLock<Arc<tokio::sync::Mutex<()>>> = OnceLock::new();
static SHARED_ACTIVE_QUEUE_ID: OnceLock<Arc<AtomicI32>> = OnceLock::new();
static SHARED_COORDINATOR: OnceLock<ChampSelectCoordinator> = OnceLock::new();
static SHARED_LAST_GAMEFLOW_PHASE: OnceLock<Arc<tokio::sync::Mutex<String>>> = OnceLock::new();
static SHARED_POLL_LOCK: OnceLock<Arc<tokio::sync::Mutex<()>>> = OnceLock::new();
static SHARED_IN_GAME_PHASE_ACTIVE: AtomicBool = AtomicBool::new(false);

struct InProgressPhaseSignal {
    active: AtomicBool,
    tx: tokio::sync::watch::Sender<bool>,
}

static SHARED_IN_PROGRESS_PHASE: OnceLock<InProgressPhaseSignal> = OnceLock::new();

fn in_progress_phase_signal() -> &'static InProgressPhaseSignal {
    SHARED_IN_PROGRESS_PHASE.get_or_init(|| {
        let (tx, _rx) = tokio::sync::watch::channel(false);
        InProgressPhaseSignal {
            active: AtomicBool::new(false),
            tx,
        }
    })
}

pub fn is_in_game_phase_active() -> bool {
    SHARED_IN_GAME_PHASE_ACTIVE.load(Ordering::SeqCst)
}

pub fn set_in_game_phase_active(active: bool) -> bool {
    SHARED_IN_GAME_PHASE_ACTIVE.swap(active, Ordering::SeqCst)
}

pub fn is_in_progress_phase_active() -> bool {
    in_progress_phase_signal().active.load(Ordering::Acquire)
}

pub fn subscribe_in_progress_phase() -> tokio::sync::watch::Receiver<bool> {
    in_progress_phase_signal().tx.subscribe()
}

pub fn set_in_progress_phase_active(active: bool) -> bool {
    let signal = in_progress_phase_signal();
    let prev = signal.active.swap(active, Ordering::SeqCst);
    if prev != active {
        let _ = signal.tx.send(active);
    }
    prev
}

pub fn shared_session_state() -> Arc<tokio::sync::Mutex<ChampSelectSessionState>> {
    Arc::clone(
        SHARED_SESSION_STATE
            .get_or_init(|| Arc::new(tokio::sync::Mutex::new(ChampSelectSessionState::default()))),
    )
}

pub fn shared_reconcile_lock() -> Arc<tokio::sync::Mutex<()>> {
    Arc::clone(RECONCILE_SERIALIZE_LOCK.get_or_init(|| Arc::new(tokio::sync::Mutex::new(()))))
}

pub fn shared_active_queue_id() -> Arc<AtomicI32> {
    Arc::clone(SHARED_ACTIVE_QUEUE_ID.get_or_init(|| Arc::new(AtomicI32::new(0))))
}

pub fn shared_coordinator() -> ChampSelectCoordinator {
    SHARED_COORDINATOR
        .get_or_init(ChampSelectCoordinator::default)
        .clone()
}

pub fn shared_last_gameflow_phase() -> Arc<tokio::sync::Mutex<String>> {
    Arc::clone(
        SHARED_LAST_GAMEFLOW_PHASE.get_or_init(|| Arc::new(tokio::sync::Mutex::new(String::new()))),
    )
}

pub fn shared_poll_lock() -> Arc<tokio::sync::Mutex<()>> {
    Arc::clone(SHARED_POLL_LOCK.get_or_init(|| Arc::new(tokio::sync::Mutex::new(()))))
}
