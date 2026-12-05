import { memo, useEffect, useState } from "react";
import { UserPreferences } from "../../types";
import type { AppUpdateState, UpdateCheckResult } from "../../hooks/useAppUpdater";
import type { AppDistributionInfo } from "../../services/ipc";
import { useTranslation } from "../../i18n";
import type { ProfileBlurUpdateOptions } from "./useProfileAppearance";
import { SettingsGeneralSection } from "./SettingsGeneralSection";
import { SettingsAutomationSection } from "./SettingsAutomationSection";
import { SettingsAppearanceSection, isBlurSliderDisabled } from "./SettingsAppearanceSection";
import { SettingsSystemSection } from "./SettingsSystemSection";
import { PatchProtectionModal } from "./PatchProtectionModal";
import { useDiagnostics } from "./useDiagnostics";
import { useLocalCache } from "./useLocalCache";
import { useAutostart } from "./useAutostart";

export { isBlurSliderDisabled };

export interface SettingsGeneralModel {
  closeToTray?: boolean;
  onCloseToTrayChange?: (enabled: boolean) => void;
}

export interface SettingsAppearanceModel {
  profileBlur?: number;
  onProfileBlurChange?: (blurPercent: number, options?: ProfileBlurUpdateOptions) => void;
  wallpaperVisible?: boolean;
  onWallpaperVisibleChange?: (visible: boolean) => void;
  hardwareAcceleration?: boolean;
  onHardwareAccelerationChange?: (enabled: boolean) => void;
  gpuRestartRequired?: boolean;
  onRestartApp?: () => void;
}

export interface SettingsUpdatesModel {
  updateState?: AppUpdateState;
  distributionInfo?: AppDistributionInfo | null;
  lastCheckResult?: UpdateCheckResult;
  lastCheckEpochSecs?: number | null;
  onCheckForUpdates?: () => void;
  onRestartToUpdate?: () => void;
  onOpenPortableRelease?: () => void;
}

export interface SettingsTabProps {
  isActive?: boolean;
  preferences: UserPreferences;
  onUpdatePreference: <K extends keyof UserPreferences>(
    key: K,
    value: UserPreferences[K]
  ) => void;
  general?: SettingsGeneralModel;
  appearance?: SettingsAppearanceModel;
  updates?: SettingsUpdatesModel;
}

export const SettingsTab = memo(function SettingsTab({
  isActive = true,
  preferences,
  onUpdatePreference,
  general,
  appearance,
  updates,
}: SettingsTabProps) {
  const { locale: activeLocale, setLocale } = useTranslation();
  const autostart = useAutostart(isActive);
  const localCache = useLocalCache(isActive);
  const diagnostics = useDiagnostics(isActive);

  const [showDisablePatchProtectionModal, setShowDisablePatchProtectionModal] = useState(false);
  const patch48hProtection = preferences.patch48hProtection ?? true;
  const autoMarkDailyMissionsRead = preferences.autoMarkDailyMissionsRead ?? false;

  useEffect(() => {
    if (!isActive || !patch48hProtection) {
      setShowDisablePatchProtectionModal(false);
    }
  }, [isActive, patch48hProtection]);

  useEffect(() => {
    if (!showDisablePatchProtectionModal) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setShowDisablePatchProtectionModal(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [showDisablePatchProtectionModal]);

  return (
    <div
      className={`tab-content ${isActive ? "active-tab" : "inactive-tab"}`}
      data-tab="settings"
      data-testid="view-settings"
      aria-hidden={!isActive}
    >
      <div className="settings-container">
        <SettingsGeneralSection
          activeLocale={activeLocale}
          onSelectLanguage={setLocale}
          autostartStatus={autostart.status}
          autostartLoading={autostart.loading}
          autostartUpdating={autostart.updating}
          autostartError={autostart.error}
          onAutostartChange={(enabled) => {
            void autostart.setAutostartEnabled(enabled);
          }}
          distributionInfo={updates?.distributionInfo}
          closeToTray={general?.closeToTray ?? false}
          onCloseToTrayChange={general?.onCloseToTrayChange}
        />

        <SettingsAutomationSection
          preferences={preferences}
          patch48hProtection={patch48hProtection}
          autoMarkDailyMissionsRead={autoMarkDailyMissionsRead}
          onUpdatePreference={onUpdatePreference}
          onRequestDisablePatchProtection={() => setShowDisablePatchProtectionModal(true)}
        />

        <SettingsAppearanceSection
          profileBlur={appearance?.profileBlur ?? 10}
          onProfileBlurChange={appearance?.onProfileBlurChange}
          wallpaperVisible={appearance?.wallpaperVisible ?? true}
          onWallpaperVisibleChange={appearance?.onWallpaperVisibleChange}
          hardwareAcceleration={appearance?.hardwareAcceleration ?? true}
          onHardwareAccelerationChange={appearance?.onHardwareAccelerationChange}
          gpuRestartRequired={appearance?.gpuRestartRequired ?? false}
          onRestartApp={appearance?.onRestartApp}
        />

        <SettingsSystemSection
          isActive={isActive}
          cacheInfo={localCache.cacheInfo}
          cacheLoading={localCache.loading}
          cacheClearing={localCache.clearing}
          cacheStatus={localCache.status}
          onClearCache={(scope) => {
            void localCache.clearCache(scope);
          }}
          updateState={updates?.updateState}
          distributionInfo={updates?.distributionInfo}
          lastUpdateCheckResult={updates?.lastCheckResult}
          lastUpdateCheckEpochSecs={updates?.lastCheckEpochSecs}
          onCheckForUpdates={updates?.onCheckForUpdates}
          onRestartToUpdate={updates?.onRestartToUpdate}
          onOpenPortableRelease={updates?.onOpenPortableRelease}
          diagnosticsCopying={diagnostics.copying}
          diagnosticsOpeningLogs={diagnostics.openingFolder}
          diagnosticsStatus={diagnostics.status}
          onCopyDiagnosticSummary={() => {
            void diagnostics.copySummary();
          }}
          onOpenLogsFolder={() => {
            void diagnostics.openLogsFolder();
          }}
        />
      </div>

      {showDisablePatchProtectionModal && (
        <PatchProtectionModal
          onRevert={() => setShowDisablePatchProtectionModal(false)}
          onAccept={() => {
            setShowDisablePatchProtectionModal(false);
            onUpdatePreference("patch48hProtection", false);
          }}
        />
      )}
    </div>
  );
});
