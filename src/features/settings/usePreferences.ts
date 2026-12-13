import { useCallback, useEffect, useRef, useState } from "react";
import {
  AppLocale,
  AppSettings,
  DEFAULT_PREFERENCES,
  FlashKeyPreference,
  NavigationState,
  NavigationStatePatch,
  UserPreferences,
} from "../../types";
import { settingsIpc } from "../../services/ipc";
import { DEFAULT_ONBOARDING_LOCALE, getSavedAppLocale, isValidAppLocale } from "../../i18n";
import {
  isValidAppSettings,
  mergeNavigationState,
} from "./preferencesStorage";
import { extractHydratedIniSettings, fetchInitialIniSettings } from "./preferencesHydration";
import { useHardwareAcceleration } from "./useHardwareAcceleration";
import {
  PROFILE_BLUR_PERSIST_DEBOUNCE_MS,
  type ProfileBlurUpdateOptions,
  useProfileAppearance,
} from "./useProfileAppearance";

export * from "./preferencesStorage";
export { PROFILE_BLUR_PERSIST_DEBOUNCE_MS, type ProfileBlurUpdateOptions };

export function usePreferences(
  onFlashKeyChange?: (newKey: FlashKeyPreference) => void,
  onPatchProtectionChange?: (enabled: boolean) => void,
  onLocaleChange?: (locale: AppLocale) => void
) {
  const [locale, setLocale] = useState<AppLocale>(
    () => getSavedAppLocale() ?? DEFAULT_ONBOARDING_LOCALE
  );
  const [needsLanguageOnboarding, setNeedsLanguageOnboarding] = useState<boolean>(false);
  const [needsFlashOnboarding, setNeedsFlashOnboarding] = useState<boolean>(false);
  const [closeToTray, setCloseToTray] = useState<boolean>(false);
  const [preferences, setPreferences] = useState<UserPreferences>(() => ({
    ...DEFAULT_PREFERENCES,
    language: getSavedAppLocale() ?? DEFAULT_ONBOARDING_LOCALE,
  }));
  const [preferencesReady, setPreferencesReady] = useState<boolean>(false);
  const gpu = useHardwareAcceleration();
  const { getGpuSeq, invalidateGpuSeq, hydrateFromIni, applyGpuStatus } = gpu;

  const {
    profileBlur,
    wallpaperVisible,
    hydrateProfileAppearance,
    updateProfileBlur,
    updateWallpaperVisible,
  } = useProfileAppearance();

  const [navigationState, setNavigationState] = useState<NavigationState | null>(null);

  const localeRef = useRef<AppLocale>(locale);
  const preferencesRef = useRef<UserPreferences>(preferences);
  const seqRef = useRef({ closeToTray: 0, navigation: 0, locale: 0 });
  const callbacksRef = useRef({ onFlashKeyChange, onPatchProtectionChange, onLocaleChange });
  callbacksRef.current = { onFlashKeyChange, onPatchProtectionChange, onLocaleChange };

  useEffect(() => {
    document.documentElement.lang = locale === "pt_BR" ? "pt-BR" : "en-US";
  }, [locale]);

  useEffect(() => {
    let active = true;
    const initSeq = { ...seqRef.current };
    const initGpuSeq = getGpuSeq();
    const initialize = async () => {
      try {
        const settings = await fetchInitialIniSettings();
        if (active && settings) {
          const hydrated = extractHydratedIniSettings(settings);
          if (seqRef.current.locale === initSeq.locale) {
            localeRef.current = hydrated.resolvedLocale;
            setLocale(hydrated.resolvedLocale);
            setNeedsLanguageOnboarding(hydrated.needsOnboarding);
          }
          preferencesRef.current = hydrated.preferences;
          setNeedsFlashOnboarding(hydrated.needsFlashOnboarding);
          if (seqRef.current.closeToTray === initSeq.closeToTray) setCloseToTray(hydrated.closeToTray);
          setPreferences(hydrated.preferences);
          hydrateProfileAppearance(hydrated.blur, hydrated.wallpaperVisible);
          hydrateFromIni(hydrated.hardwareAcceleration, initGpuSeq);
          if (seqRef.current.navigation === initSeq.navigation) setNavigationState(hydrated.navigation);
        }

        try {
          const status = await settingsIpc.getHardwareAccelerationStatus();
          if (active) applyGpuStatus(status, initGpuSeq);
        } catch {
          // Ignore in non-Tauri environments
        }
      } finally {
        if (active) setPreferencesReady(true);
      }
    };

    initialize();
    return () => {
      active = false;
      invalidateGpuSeq();
      for (const k of ["closeToTray", "navigation", "locale"] as const) {
        seqRef.current[k] += 1;
      }
    };
  }, [applyGpuStatus, getGpuSeq, hydrateFromIni, hydrateProfileAppearance, invalidateGpuSeq]);

  const commitPreferences = useCallback((patch: Partial<UserPreferences>, persist = false) => {
    const next: UserPreferences = { ...preferencesRef.current, ...patch };
    preferencesRef.current = next;
    setPreferences(next);
    if (persist) settingsIpc.syncUserPreferences(next).catch(() => {});
    return next;
  }, []);

  const runLocaleIpc = useCallback(
    (seq: number, target: AppLocale, request: Promise<unknown>) => {
      const notify = () => {
        if (seqRef.current.locale === seq) callbacksRef.current.onLocaleChange?.(target);
      };
      request.then(notify).catch(notify);
    },
    []
  );

  const runSequencedSettingsUpdate = useCallback(
    (key: "closeToTray" | "navigation", request: Promise<unknown>, apply: (s: AppSettings) => void) => {
      const seq = ++seqRef.current[key];
      request
        .then((updated) => {
          if (seqRef.current[key] === seq && isValidAppSettings(updated)) apply(updated);
        })
        .catch(() => {});
    },
    []
  );

  const changeLanguage = useCallback(
    (nextLocale: AppLocale) => {
      const seq = ++seqRef.current.locale;
      localeRef.current = nextLocale;
      setLocale(nextLocale);
      setNeedsLanguageOnboarding(false);
      commitPreferences({ language: nextLocale }, true);
      runLocaleIpc(seq, nextLocale, settingsIpc.setLocale(nextLocale));
    },
    [commitPreferences, runLocaleIpc]
  );

  const updatePreference = useCallback(
    <K extends keyof UserPreferences>(key: K, value: UserPreferences[K]) => {
      if (key === "language" && isValidAppLocale(value)) {
        changeLanguage(value);
        return;
      }
      commitPreferences({ [key]: value } as Pick<UserPreferences, K>, true);
      if (key === "patch48hProtection") callbacksRef.current.onPatchProtectionChange?.(Boolean(value));
      if (key === "flashKey") callbacksRef.current.onFlashKeyChange?.(value as FlashKeyPreference);
    },
    [changeLanguage, commitPreferences]
  );

  const previewOnboardingLocale = useCallback(
    (nextLocale: AppLocale) => {
      seqRef.current.locale += 1;
      localeRef.current = nextLocale;
      setLocale(nextLocale);
      commitPreferences({ language: nextLocale });
    },
    [commitPreferences]
  );

  const confirmLanguageOnboarding = useCallback(() => {
    const seq = ++seqRef.current.locale;
    const selectedLocale = localeRef.current;
    setNeedsLanguageOnboarding(false);
    commitPreferences({ language: selectedLocale }, true);
    runLocaleIpc(seq, selectedLocale, settingsIpc.completeLanguageOnboarding(selectedLocale));
  }, [commitPreferences, runLocaleIpc]);

  const previewOnboardingFlashKey = useCallback(
    (nextKey: FlashKeyPreference) => {
      commitPreferences({ flashKey: nextKey });
    },
    [commitPreferences]
  );

  const confirmFlashOnboarding = useCallback(() => {
    const selectedFlashKey = preferencesRef.current.flashKey;
    setNeedsFlashOnboarding(false);
    commitPreferences({ flashKey: selectedFlashKey }, true);
    settingsIpc.completeFlashOnboarding(selectedFlashKey).catch(() => {});
    callbacksRef.current.onFlashKeyChange?.(selectedFlashKey);
  }, [commitPreferences]);

  const updateCloseToTray = useCallback(
    (enabled: boolean) => {
      setCloseToTray(enabled);
      runSequencedSettingsUpdate("closeToTray", settingsIpc.setCloseToTray(enabled), (updated) => {
        setCloseToTray(Boolean(updated.general.closeToTray));
      });
    },
    [runSequencedSettingsUpdate]
  );

  const updateNavigationState = useCallback(
    (patch: NavigationStatePatch) => {
      setNavigationState((prev) => mergeNavigationState(prev, patch));
      runSequencedSettingsUpdate("navigation", settingsIpc.updateNavigationState(patch), (updated) => {
        setNavigationState(updated.navigation);
      });
    },
    [runSequencedSettingsUpdate]
  );

  return {
    locale,
    needsLanguageOnboarding,
    previewOnboardingLocale,
    confirmLanguageOnboarding,
    needsFlashOnboarding,
    previewOnboardingFlashKey,
    confirmFlashOnboarding,
    changeLanguage,
    closeToTray,
    updateCloseToTray,
    preferences,
    updatePreference,
    profileBlur,
    updateProfileBlur,
    wallpaperVisible,
    updateWallpaperVisible,
    hardwareAcceleration: gpu.hardwareAcceleration,
    updateHardwareAcceleration: gpu.updateHardwareAcceleration,
    gpuRestartRequired: gpu.gpuRestartRequired,
    restartApp: gpu.restartApp,
    navigationState,
    updateNavigationState,
    iniBacked: preferencesReady,
    preferencesReady,
  };
}
