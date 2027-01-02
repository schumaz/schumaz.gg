use heck::ToKebabCase;
use serde::{Deserialize, Serialize};
use specta::{Type, Types, datatype::DataType};

use crate::{
    BootstrapStatus, CacheClearScope, ChampSelectReconciledPayload, ChampSelectedPayload,
    ChampionBuild, InjectionReport, SummonerInfo,
};

/// IPC event metadata registered purely for TypeScript bindings generation without pulling Tauri.
pub struct IpcEventSpec {
    pub struct_name: &'static str,
    pub event_name: String,
    pub data_type: DataType,
}

/// Built-in Tauri event specification mirrored from `tauri-specta 2.0.0`.
pub struct BuiltinTauriEvent {
    pub accessor: &'static str,
    pub name: &'static str,
    pub payload: Option<&'static str>,
    pub docs: &'static str,
}

/// Built-in Tauri events always emitted under `tauriEvents` by `tauri-specta 2.0.0`.
pub const BUILTIN_TAURI_EVENTS: &[BuiltinTauriEvent] = &[
    BuiltinTauriEvent {
        accessor: "windowResized",
        name: "tauri://resize",
        payload: Some("{ width: number; height: number }"),
        docs: "A window was resized. Payload: the new inner size, in physical pixels.",
    },
    BuiltinTauriEvent {
        accessor: "windowMoved",
        name: "tauri://move",
        payload: Some("{ x: number; y: number }"),
        docs: "A window moved. Payload: the new outer position, in physical pixels.",
    },
    BuiltinTauriEvent {
        accessor: "windowCloseRequested",
        name: "tauri://close-requested",
        payload: None,
        docs: "The user requested that a window close.",
    },
    BuiltinTauriEvent {
        accessor: "windowDestroyed",
        name: "tauri://destroyed",
        payload: None,
        docs: "A window was destroyed.",
    },
    BuiltinTauriEvent {
        accessor: "windowFocus",
        name: "tauri://focus",
        payload: None,
        docs: "A window gained focus.",
    },
    BuiltinTauriEvent {
        accessor: "windowBlur",
        name: "tauri://blur",
        payload: None,
        docs: "A window lost focus.",
    },
    BuiltinTauriEvent {
        accessor: "windowScaleFactorChanged",
        name: "tauri://scale-change",
        payload: Some("{ scaleFactor: number; size: { width: number; height: number } }"),
        docs: "The scale factor of the monitor a window is on changed. Payload: the new scale factor and inner size, in physical pixels.",
    },
    BuiltinTauriEvent {
        accessor: "windowThemeChanged",
        name: "tauri://theme-changed",
        payload: Some("\"light\" | \"dark\""),
        docs: "The system or window theme changed.",
    },
    BuiltinTauriEvent {
        accessor: "windowCreated",
        name: "tauri://window-created",
        payload: Some("{ label: string }"),
        docs: "A window was created.",
    },
    BuiltinTauriEvent {
        accessor: "windowSuspended",
        name: "tauri://suspended",
        payload: None,
        docs: "A window's event loop was suspended. Mobile only.",
    },
    BuiltinTauriEvent {
        accessor: "windowResumed",
        name: "tauri://resumed",
        payload: None,
        docs: "A window's event loop was resumed. Mobile only.",
    },
    BuiltinTauriEvent {
        accessor: "webviewCreated",
        name: "tauri://webview-created",
        payload: Some("{ label: string }"),
        docs: "A webview was created.",
    },
    BuiltinTauriEvent {
        accessor: "dragEnter",
        name: "tauri://drag-enter",
        payload: Some("{ paths: string[]; position: { x: number; y: number } }"),
        docs: "The user dragged files onto a window. Payload: the dragged paths and the pointer position.",
    },
    BuiltinTauriEvent {
        accessor: "dragOver",
        name: "tauri://drag-over",
        payload: Some("{ position: { x: number; y: number } }"),
        docs: "The user is moving dragged files over a window. Payload: the pointer position.",
    },
    BuiltinTauriEvent {
        accessor: "dragDrop",
        name: "tauri://drag-drop",
        payload: Some("{ paths: string[]; position: { x: number; y: number } }"),
        docs: "The user dropped files onto a window. Payload: the dropped paths and the pointer position.",
    },
    BuiltinTauriEvent {
        accessor: "dragLeave",
        name: "tauri://drag-leave",
        payload: None,
        docs: "The drag operation left a window or was cancelled.",
    },
];

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct BootstrapProgress(pub BootstrapStatus);

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct LcuConnected(pub SummonerInfo);

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct LcuDisconnected;

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct ChampSelected(pub ChampSelectedPayload);

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct ChampSelectEnded;

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct RecommendedBuild(pub ChampionBuild);

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct BuildInjected(pub InjectionReport);

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct ChampSelectReconciled(pub ChampSelectReconciledPayload);

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct ProfileRefreshRequested;

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct GameflowPhaseChanged(pub String);

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct MatchEnded;

/// Emitted when the main window becomes minimized/hidden (`true`) or restored/visible (`false`).
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct WindowMinimizedChanged(pub bool);

/// Emitted after local caches are cleared so frontend hooks invalidate their in-memory caches.
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct CacheCleared(pub CacheClearScope);

fn spec<T: Type>(struct_name: &'static str, types: &mut Types) -> IpcEventSpec {
    IpcEventSpec {
        struct_name,
        event_name: struct_name.to_kebab_case(),
        data_type: T::definition(types),
    }
}

pub fn collect_events(types: &mut Types) -> Vec<IpcEventSpec> {
    vec![
        spec::<BootstrapProgress>("BootstrapProgress", types),
        spec::<LcuConnected>("LcuConnected", types),
        spec::<LcuDisconnected>("LcuDisconnected", types),
        spec::<ChampSelected>("ChampSelected", types),
        spec::<ChampSelectEnded>("ChampSelectEnded", types),
        spec::<RecommendedBuild>("RecommendedBuild", types),
        spec::<BuildInjected>("BuildInjected", types),
        spec::<ChampSelectReconciled>("ChampSelectReconciled", types),
        spec::<ProfileRefreshRequested>("ProfileRefreshRequested", types),
        spec::<GameflowPhaseChanged>("GameflowPhaseChanged", types),
        spec::<MatchEnded>("MatchEnded", types),
        spec::<WindowMinimizedChanged>("WindowMinimizedChanged", types),
        spec::<CacheCleared>("CacheCleared", types),
    ]
}
