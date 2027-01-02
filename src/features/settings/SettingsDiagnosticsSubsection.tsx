import type { DiagnosticCacheMetrics, LocalCacheInfo } from "../../types";
import { useTranslation } from "../../i18n";
import { formatCacheBytes } from "./SettingsCacheSubsection";
import {
  formatGpuModeLabel,
  type ActiveGpuMode,
  type DiagnosticsFeedbackStatus,
} from "./useDiagnostics";

interface SettingsDiagnosticsSubsectionProps {
  copying?: boolean;
  openingFolder?: boolean;
  status?: DiagnosticsFeedbackStatus;
  activeGpuMode?: ActiveGpuMode | null;
  cacheMetrics?: Partial<DiagnosticCacheMetrics> | null;
  cacheInfo?: LocalCacheInfo | null;
  snapshotMs?: number | null;
  onCopySummary?: () => void;
  onOpenLogsFolder?: () => void;
}

export function SettingsDiagnosticsSubsection({
  copying = false,
  openingFolder = false,
  status = "idle",
  activeGpuMode = null,
  cacheMetrics = null,
  cacheInfo = null,
  snapshotMs = null,
  onCopySummary,
  onOpenLogsFolder,
}: SettingsDiagnosticsSubsectionProps) {
  const { t } = useTranslation();

  let statusText = t("settings.diagnosticsStatusIdle");
  let statusTone: "neutral" | "success" | "error" = "neutral";

  if (status === "copied") {
    statusText = t("settings.diagnosticsStatusCopied");
    statusTone = "success";
  } else if (status === "copy-error") {
    statusText = t("settings.diagnosticsStatusCopyError");
    statusTone = "error";
  } else if (status === "folder-error") {
    statusText = t("settings.diagnosticsStatusFolderError");
    statusTone = "error";
  }

  const gpuLabel = activeGpuMode ? formatGpuModeLabel(activeGpuMode) : "—";
  const gpuToneClass = activeGpuMode ? `is-${activeGpuMode}` : "";

  const hitRate = cacheMetrics?.hitRatePercent;
  const hitRateLabel = typeof hitRate === "number" ? `${hitRate}%` : "—";
  const hitRateToneClass = typeof hitRate === "number" && hitRate >= 75 ? "is-good" : "";
  const hitRateTitle =
    cacheMetrics &&
    typeof cacheMetrics.ramHits === "number" &&
    typeof cacheMetrics.diskHits === "number" &&
    typeof cacheMetrics.misses === "number"
      ? t("settings.diagnosticsPillCacheTitle", {
          ram: cacheMetrics.ramHits,
          disk: cacheMetrics.diskHits,
          misses: cacheMetrics.misses,
        })
      : undefined;

  const localSpaceLabel = cacheInfo ? formatCacheBytes(cacheInfo.totalBytes) : "—";
  const localSpaceTitle = cacheInfo
    ? t("settings.diagnosticsPillSpaceTitle", { count: cacheInfo.fileCount })
    : undefined;

  const snapshotLabel = typeof snapshotMs === "number" ? `${snapshotMs} ms` : "—";

  return (
    <div className="settings-subsection" data-testid="settings-subgroup-diagnostics">
      <div className="settings-group-header">
        <h3>{t("settings.diagnosticsTitle")}</h3>
        <p className="card-desc">{t("settings.diagnosticsDesc")}</p>
      </div>

      <div
        className="settings-health-strip"
        aria-label={t("settings.diagnosticsHealthAria")}
        data-testid="settings-diagnostics-health-strip"
      >
        <span
          className={`settings-health-pill ${gpuToneClass}`.trim()}
          data-testid="settings-health-pill-gpu"
        >
          <span className="settings-health-pill-label">
            {t("settings.diagnosticsPillGpuLabel")}
          </span>
          <span className="settings-health-pill-value">{gpuLabel}</span>
        </span>

        <span
          className={`settings-health-pill ${hitRateToneClass}`.trim()}
          data-testid="settings-health-pill-cache"
          title={hitRateTitle}
        >
          <span className="settings-health-pill-label">
            {t("settings.diagnosticsPillCacheLabel")}
          </span>
          <span className="settings-health-pill-value">{hitRateLabel}</span>
        </span>

        <span
          className="settings-health-pill"
          data-testid="settings-health-pill-space"
          title={localSpaceTitle}
        >
          <span className="settings-health-pill-label">
            {t("settings.diagnosticsPillSpaceLabel")}
          </span>
          <span className="settings-health-pill-value">{localSpaceLabel}</span>
        </span>

        <span
          className="settings-health-pill"
          data-testid="settings-health-pill-snapshot"
        >
          <span className="settings-health-pill-label">
            {t("settings.diagnosticsPillSnapshotLabel")}
          </span>
          <span className="settings-health-pill-value">{snapshotLabel}</span>
        </span>
      </div>

      <div className="settings-list">
        <div className="settings-item settings-updates-row">
          <div className="settings-item-text">
            <span className="settings-item-title">{t("settings.diagnosticsRowTitle")}</span>
            <span
              className={`settings-item-desc settings-updates-status is-${statusTone}`}
              data-testid="settings-diagnostics-status"
              role="status"
            >
              {statusText}
            </span>
          </div>

          <div className="settings-updates-actions">
            <button
              type="button"
              className="settings-updates-btn is-secondary"
              data-testid="settings-diagnostics-copy-btn"
              disabled={copying}
              onClick={() => onCopySummary?.()}
            >
              {copying ? t("settings.diagnosticsCopyingBtn") : t("settings.diagnosticsCopyBtn")}
            </button>
            <button
              type="button"
              className="settings-updates-btn is-secondary"
              data-testid="settings-diagnostics-open-logs-btn"
              disabled={openingFolder}
              onClick={() => onOpenLogsFolder?.()}
            >
              {openingFolder
                ? t("settings.diagnosticsOpeningLogsBtn")
                : t("settings.diagnosticsOpenLogsBtn")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
