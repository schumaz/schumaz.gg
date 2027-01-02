import { memo } from "react";
import type { CacheClearScope, DiagnosticCacheMetrics, LocalCacheInfo } from "../../types";
import type { AppUpdateState, UpdateCheckResult } from "../../hooks/useAppUpdater";
import type { AppDistributionInfo } from "../../services/ipc";
import { useTranslation } from "../../i18n";
import { SettingsCacheSubsection } from "./SettingsCacheSubsection";
import { SettingsDiagnosticsSubsection } from "./SettingsDiagnosticsSubsection";
import { SettingsUpdatesSubsection } from "./SettingsUpdatesSubsection";
import type { ActiveGpuMode, DiagnosticsFeedbackStatus } from "./useDiagnostics";
import type { LocalCacheStatus } from "./useLocalCache";

interface SettingsSystemSectionProps {
  isActive?: boolean;
  cacheInfo?: LocalCacheInfo | null;
  cacheLoading?: boolean;
  cacheClearing?: boolean;
  cacheStatus?: LocalCacheStatus;
  onClearCache?: (scope: CacheClearScope) => void;
  favoritesCount?: number;
  onResetFavorites?: () => void;
  updateState?: AppUpdateState;
  distributionInfo?: AppDistributionInfo | null;
  lastUpdateCheckResult?: UpdateCheckResult;
  lastUpdateCheckEpochSecs?: number | null;
  onCheckForUpdates?: () => void;
  onRestartToUpdate?: () => void;
  onOpenPortableRelease?: () => void;
  diagnosticsCopying?: boolean;
  diagnosticsOpeningLogs?: boolean;
  diagnosticsStatus?: DiagnosticsFeedbackStatus;
  diagnosticsGpuMode?: ActiveGpuMode | null;
  diagnosticsCacheMetrics?: Partial<DiagnosticCacheMetrics> | null;
  diagnosticsSnapshotMs?: number | null;
  onCopyDiagnosticSummary?: () => void;
  onOpenLogsFolder?: () => void;
}

export const SettingsSystemSection = memo(function SettingsSystemSection({
  isActive = true,
  cacheInfo = null,
  cacheLoading = false,
  cacheClearing = false,
  cacheStatus = "idle",
  onClearCache,
  favoritesCount = 0,
  onResetFavorites,
  updateState = { status: "idle" },
  distributionInfo = null,
  lastUpdateCheckResult = "idle",
  lastUpdateCheckEpochSecs = null,
  onCheckForUpdates,
  onRestartToUpdate,
  onOpenPortableRelease,
  diagnosticsCopying = false,
  diagnosticsOpeningLogs = false,
  diagnosticsStatus = "idle",
  diagnosticsGpuMode = null,
  diagnosticsCacheMetrics = null,
  diagnosticsSnapshotMs = null,
  onCopyDiagnosticSummary,
  onOpenLogsFolder,
}: SettingsSystemSectionProps) {
  const { t } = useTranslation();

  return (
    <div className="settings-section-group" data-testid="settings-group-system">
      <h2 className="settings-section-title">{t("settings.systemGroupTitle")}</h2>

      <section className="card settings-group-card" data-testid="settings-subgroup-system">
        <SettingsCacheSubsection
          isActive={isActive}
          cacheInfo={cacheInfo}
          cacheLoading={cacheLoading}
          cacheClearing={cacheClearing}
          cacheStatus={cacheStatus}
          onClearCache={onClearCache}
          favoritesCount={favoritesCount}
          onResetFavorites={onResetFavorites}
        />

        <div className="settings-card-divider" />

        <SettingsUpdatesSubsection
          updateState={updateState}
          distributionInfo={distributionInfo}
          lastUpdateCheckResult={lastUpdateCheckResult}
          lastUpdateCheckEpochSecs={lastUpdateCheckEpochSecs}
          onCheckForUpdates={onCheckForUpdates}
          onRestartToUpdate={onRestartToUpdate}
          onOpenPortableRelease={onOpenPortableRelease}
        />

        <div className="settings-card-divider" />

        <SettingsDiagnosticsSubsection
          copying={diagnosticsCopying}
          openingFolder={diagnosticsOpeningLogs}
          status={diagnosticsStatus}
          activeGpuMode={diagnosticsGpuMode}
          cacheMetrics={diagnosticsCacheMetrics}
          cacheInfo={cacheInfo}
          snapshotMs={diagnosticsSnapshotMs}
          onCopySummary={onCopyDiagnosticSummary}
          onOpenLogsFolder={onOpenLogsFolder}
        />
      </section>
    </div>
  );
});
