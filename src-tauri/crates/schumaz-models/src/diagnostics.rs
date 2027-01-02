use serde::{Deserialize, Serialize};
use specta::Type;

/// Aggregated local L1 RAM and disk cache counters and hit rate.
#[derive(Debug, Clone, Default, Serialize, Deserialize, Type, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosticCacheMetrics {
    #[serde(default)]
    pub ram_hits: u64,
    #[serde(default)]
    pub disk_hits: u64,
    #[serde(default)]
    pub misses: u64,
    #[serde(default)]
    pub stale_fallbacks: u64,
    #[serde(default)]
    pub total_lookups: u64,
    /// Rounded percentage (`0..=100`) of lookups served from L1 RAM or disk cache (`None` when `total_lookups == 0`).
    #[serde(default)]
    pub hit_rate_percent: Option<u8>,
}

/// Sanitized local diagnostic snapshot exported for troubleshooting without external telemetry.
#[derive(Debug, Clone, Default, Serialize, Deserialize, Type, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosticSummary {
    pub app_version: String,
    pub distribution_mode: String,
    pub os_version: String,
    pub architecture: String,
    pub locale: String,
    pub gpu_saved: bool,
    pub gpu_active: bool,
    pub close_to_tray: bool,
    pub lcu_connected: bool,
    pub gameflow_phase: String,
    pub ddragon_version: Option<String>,
    pub active_patch: Option<String>,
    #[serde(default)]
    pub cache_metrics: DiagnosticCacheMetrics,
    pub recent_issues: Vec<String>,
    pub formatted_text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BootstrapStatus {
    pub stage: String,
    pub progress: u8,
    pub disk_ready: bool,
    pub network_ready: bool,
}

impl Default for BootstrapStatus {
    fn default() -> Self {
        Self {
            stage: "initializing".to_string(),
            progress: 0,
            disk_ready: false,
            network_ready: false,
        }
    }
}
