import { useCallback, useEffect, useRef, useState } from "react";
import {
  AppLocale, AppSettings, DEFAULT_PREFERENCES, FlashKeyPreference,
  NavigationState, NavigationStatePatch, UserPreferences,
} from "../../types";
import { settingsIpc } from "../../services/ipc";
import {
  DEFAULT_ONBOARDING_LOCALE, ensureLocaleLoaded, getSavedAppLocale, isLocaleLoaded, isValidAppLocale,
} from "../../i18n";
import {
  createPreferencesSeqState, invalidatePreferencesSeqState, isValidAppSettings,
  mergeNavigationState, type PreferencesSeqState,
} from "./preferencesStorage";
import { extractHydratedIniSettings, fetchInitialIniSettings } from "./preferencesHydration";
import { useFavoriteChampions } from "./useFavoriteChampions";
import { useHardwareAcceleration } from "./useHardwareAcceleration";
import { PROFILE_BLUR_PERSIST_DEBOUNCE_MS, type ProfileBlurUpdateOptions, useProfileAppearance } from "./useProfileAppearance";

export * from "./preferencesStorage";
export { PROFILE_BLUR_PERSIST_DEBOUNCE_MS, type ProfileBlurUpdateOptions };

export function usePreferences(
  onFlashKeyChange?: (newKey: FlashKeyPreference) => void,
  onPatchProtectionChange?: (enabled: boolean) => void,
  onLocaleChange?: (locale: AppLocale) => void
) {
  const [locale, setLocale] = useState<AppLocale>(() => getSavedAppLocale() ?? DEFAULT_ONBOARDING_LOCALE);
  const [committedLocale, setCommittedLocale] = useState<AppLocale>(locale);
  const [needsLanguageOnboarding, setNeedsLanguageOnboarding] = useState<boolean>(false);
  const [needsFlashOnboarding, setNeedsFlashOnboarding] = useState<boolean>(false);
  const [closeToTray, setCloseToTray] = useState<boolean>(false);
  const [preferences, setPreferences] = useState<UserPreferences>(() => ({ ...DEFAULT_PREFERENCES, language: locale }));
  const [preferencesReady, setPreferencesReady] = useState<boolean>(false);
  const gpu = useHardwareAcceleration();
  const { getGpuSeq, invalidateGpuSeq, hydrateFromIni, applyGpuStatus } = gpu;
  const appearance = useProfileAppearance();
  const { hydrateProfileAppearance } = appearance;
  const favorites = useFavoriteChampions();
  const { getFavoritesSeq, invalidateFavoritesSeq, hydrateFavoritesFromIni } = favorites;

  const [navigationState, setNavigationState] = useState<NavigationState | null>(null);

  const localeRef = useRef<AppLocale>(locale);
  const preferencesRef = useRef<UserPreferences>(preferences);
  const seqRef = useRef<PreferencesSeqState>(createPreferencesSeqState());
  const callbacksRef = useRef({ onFlashKeyChange, onPatchProtectionChange, onLocaleChange });
  callbacksRef.current = { onFlashKeyChange, onPatchProtectionChange, onLocaleChange };

  useEffect(() => {
    document.documentElement.lang = locale === "pt_BR" ? "pt-BR" : "en-US";
  }, [locale]);

  useEffect(() => {
    let active = true;
    const initSeq = { ...seqRef.current };
    const initGpuSeq = getGpuSeq();
    const initFavSeq = getFavoritesSeq();
    const initialize = async () => {
      try {
        const [settings, gpuStatus] = await Promise.all([
          fetchInitialIniSettings(),
          settingsIpc.getHardwareAccelerationStatus().catch(() => null),
        ]);
        if (!active) return;

        if (settings) {
          const hydrated = extractHydratedIniSettings(settings);
          await ensureLocaleLoaded(hydrated.resolvedLocale).catch(() => {});
          if (!active) return;
          if (hydrated.needsOnboarding) {
            const other: AppLocale = hydrated.resolvedLocale === "pt_BR" ? "en_US" : "pt_BR";
            void ensureLocaleLoaded(other).catch(() => {});
          }
          if (seqRef.current.locale === initSeq.locale) {
            localeRef.current = hydrated.resolvedLocale;
            setLocale(hydrated.resolvedLocale);
            setCommittedLocale(hydrated.resolvedLocale);
            setNeedsLanguageOnboarding(hydrated.needsOnboarding);
          }
          if (seqRef.current.preferences === initSeq.preferences) {
            preferencesRef.current = hydrated.preferences;
            setNeedsFlashOnboarding(hydrated.needsFlashOnboarding);
            setPreferences(hydrated.preferences);
          }
          if (seqRef.current.closeToTray === initSeq.closeToTray) setCloseToTray(hydrated.closeToTray);
          hydrateProfileAppearance(hydrated.blur, hydrated.wallpaperVisible);
          hydrateFromIni(hydrated.hardwareAcceleration, initGpuSeq);
          hydrateFavoritesFromIni(hydrated.navigation.favoriteChampions, initFavSeq);
          if (seqRef.current.navigation === initSeq.navigation) setNavigationState(hydrated.navigation);
        } else {
          await ensureLocaleLoaded(localeRef.current).catch(() => {});
          if (!active) return;
        }

        if (gpuStatus) applyGpuStatus(gpuStatus, initGpuSeq);
      } finally {
        if (active) setPreferencesReady(true);
      }
    };

    initialize();
    return () => {
      active = false;
      invalidateGpuSeq();
      invalidateFavoritesSeq();
      invalidatePreferencesSeqState(seqRef.current);
    };
  }, [
    applyGpuStatus, getFavoritesSeq, getGpuSeq, hydrateFavoritesFromIni,
    hydrateFromIni, hydrateProfileAppearance, invalidateFavoritesSeq, invalidateGpuSeq,
  ]);

  const commitPreferences = useCallback((patch: Partial<UserPreferences>, persist = false): Promise<void> => {
    seqRef.current.preferences += 1;
    const next: UserPreferences = { ...preferencesRef.current, ...patch };
    preferencesRef.current = next;
    setPreferences(next);
    return persist ? Promise.resolve(settingsIpc.syncUserPreferences(next)).catch(() => {}) : Promise.resolve();
  }, []);

  const runLocaleIpc = useCallback(
    (seq: number, target: AppLocale, request: Promise<unknown>) => {
      const notify = () => {
        if (seqRef.current.locale === seq) {
          setCommittedLocale(target);
          callbacksRef.current.onLocaleChange?.(target);
        }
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

  const withLoadedLocale = useCallback((seq: number, target: AppLocale, apply: () => void) => {
    const run = () => { if (seqRef.current.locale === seq) apply(); };
    if (isLocaleLoaded(target)) run();
    else void ensureLocaleLoaded(target).then(run, run);
  }, []);

  const changeLanguage = useCallback(
    (nextLocale: AppLocale) => {
      const seq = ++seqRef.current.locale;
      localeRef.current = nextLocale;
      withLoadedLocale(seq, nextLocale, () => {
        setLocale(nextLocale);
        setNeedsLanguageOnboarding(false);
        commitPreferences({ language: nextLocale }, true);
        runLocaleIpc(seq, nextLocale, settingsIpc.setLocale(nextLocale));
      });
    },
    [commitPreferences, runLocaleIpc, withLoadedLocale]
  );

  const updatePreference = useCallback(
    <K extends keyof UserPreferences>(key: K, value: UserPreferences[K]) => {
      if (key === "language" && isValidAppLocale(value)) {
        changeLanguage(value);
        return;
      }
      const syncPromise = commitPreferences({ [key]: value } as Pick<UserPreferences, K>, true);
      if (key === "patch48hProtection") {
        const seq = ++seqRef.current.patchProtection;
        const enabled = Boolean(value);
        void syncPromise.then(() => {
          if (seqRef.current.patchProtection === seq) {
            callbacksRef.current.onPatchProtectionChange?.(enabled);
          }
        });
      }
      if (key === "flashKey") callbacksRef.current.onFlashKeyChange?.(value as FlashKeyPreference);
    },
    [changeLanguage, commitPreferences]
  );

  const previewOnboardingLocale = useCallback(
    (nextLocale: AppLocale) => {
      const seq = ++seqRef.current.locale;
      localeRef.current = nextLocale;
      withLoadedLocale(seq, nextLocale, () => {
        setLocale(nextLocale);
        commitPreferences({ language: nextLocale });
      });
    },
    [commitPreferences, withLoadedLocale]
  );

  const confirmLanguageOnboarding = useCallback(() => {
    const seq = ++seqRef.current.locale;
    const selectedLocale = localeRef.current;
    withLoadedLocale(seq, selectedLocale, () => {
      setNeedsLanguageOnboarding(false);
      commitPreferences({ language: selectedLocale }, true);
      runLocaleIpc(seq, selectedLocale, settingsIpc.completeLanguageOnboarding(selectedLocale));
    });
  }, [commitPreferences, runLocaleIpc, withLoadedLocale]);

  const previewOnboardingFlashKey = useCallback(
    (nextKey: FlashKeyPreference) => { void commitPreferences({ flashKey: nextKey }); },
    [commitPreferences]
  );

  const confirmFlashOnboarding = useCallback(() => {
    const selectedFlashKey = preferencesRef.current.flashKey;
    setNeedsFlashOnboarding(false);
    void commitPreferences({ flashKey: selectedFlashKey }, true);
    settingsIpc.completeFlashOnboarding(selectedFlashKey).catch(() => {});
    callbacksRef.current.onFlashKeyChange?.(selectedFlashKey);
  }, [commitPreferences]);

  const updateCloseToTray = useCallback((enabled: boolean) => {
    setCloseToTray(enabled);
    runSequencedSettingsUpdate("closeToTray", settingsIpc.setCloseToTray(enabled), (u) => setCloseToTray(Boolean(u.general.closeToTray)));
  }, [runSequencedSettingsUpdate]);

  const updateNavigationState = useCallback((patch: NavigationStatePatch) => {
    setNavigationState((prev) => mergeNavigationState(prev, patch));
    runSequencedSettingsUpdate("navigation", settingsIpc.updateNavigationState(patch), (u) => setNavigationState(u.navigation));
  }, [runSequencedSettingsUpdate]);

  return {
    locale, committedLocale,
    needsLanguageOnboarding, previewOnboardingLocale, confirmLanguageOnboarding,
    needsFlashOnboarding, previewOnboardingFlashKey, confirmFlashOnboarding,
    changeLanguage, closeToTray, updateCloseToTray, preferences, updatePreference,
    profileBlur: appearance.profileBlur, updateProfileBlur: appearance.updateProfileBlur,
    wallpaperVisible: appearance.wallpaperVisible, updateWallpaperVisible: appearance.updateWallpaperVisible,
    hardwareAcceleration: gpu.hardwareAcceleration, updateHardwareAcceleration: gpu.updateHardwareAcceleration,
    gpuRestartRequired: gpu.gpuRestartRequired, restartApp: gpu.restartApp,
    navigationState, updateNavigationState,
    favoriteChampions: favorites.favoriteChampions, toggleFavoriteChampion: favorites.toggleFavoriteChampion,
    resetFavoriteChampions: favorites.resetFavoriteChampions,
    iniBacked: preferencesReady, preferencesReady,
  };
}
