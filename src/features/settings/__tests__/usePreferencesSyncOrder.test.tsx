import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AppSettings } from "../../../types";
import { settingsIpc } from "../../../services/ipc";
import { usePreferences } from "../usePreferences";

vi.mock("../../../services/ipc", () => ({
  settingsIpc: {
    getAppSettings: vi.fn(),
    getHardwareAccelerationStatus: vi.fn(),
    syncUserPreferences: vi.fn(),
    setLocale: vi.fn(),
    completeLanguageOnboarding: vi.fn(),
    completeFlashOnboarding: vi.fn(),
    setCloseToTray: vi.fn(),
    updateNavigationState: vi.fn(),
    setFavoriteChampions: vi.fn(),
    setHardwareAcceleration: vi.fn(),
    updateProfileAppearance: vi.fn(),
  },
  windowIpc: {
    restartApp: vi.fn(),
  },
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeIniSettings(overrides: Partial<AppSettings> = {}): AppSettings {
  return {
    general: { language: "pt_BR", languageOnboardingCompleted: true, flashOnboardingCompleted: true, closeToTray: false },
    automation: {
      autoInjectRunes: true, autoInjectSpells: true, autoInjectItems: true,
      flashKey: "D", patch48hProtection: true, autoMarkDailyMissionsRead: true, language: "pt_BR",
    },
    profileAppearance: { profileBlurPercent: 10, wallpaperVisible: true },
    graphics: { hardwareAcceleration: true },
    window: { windowWidth: 1280, windowHeight: 720, windowX: null, windowY: null, windowMaximized: false, windowMonitor: null },
    navigation: {
      savedAramMode: null, profileMatchModeFilter: "all", aramMayhemLastChampion: null,
      rankedFilterRegion: "global", rankedFilterTier: "emerald_plus", rankedFilterLane: "all",
      rankedFilterPatch: null, rankedChampionTierFilter: "all", arenaFilterPatch: null,
      arenaChampionTierFilter: "all", lastSummonerId: null, favoriteChampions: [],
    },
    ...overrides,
  };
}

describe("usePreferences INI hydration race & IPC commit order (MAX-09.3)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    const ini = makeIniSettings();
    vi.mocked(settingsIpc.getAppSettings).mockResolvedValue(ini);
    vi.mocked(settingsIpc.getHardwareAccelerationStatus).mockResolvedValue({
      enabled: true,
      active_at_startup: true,
    });
    vi.mocked(settingsIpc.syncUserPreferences).mockResolvedValue(undefined);
    vi.mocked(settingsIpc.setLocale).mockResolvedValue(undefined);
    vi.mocked(settingsIpc.completeLanguageOnboarding).mockResolvedValue(ini);
  });

  it("does not let delayed INI hydration overwrite preferences mutated before getAppSettings resolves", async () => {
    const iniDeferred = deferred<AppSettings>();
    vi.mocked(settingsIpc.getAppSettings).mockReturnValueOnce(iniDeferred.promise);

    const { result } = renderHook(() => usePreferences());

    act(() => {
      result.current.updatePreference("flashKey", "F");
      result.current.updatePreference("patch48hProtection", false);
    });

    const baseIni = makeIniSettings();
    await act(async () => {
      iniDeferred.resolve(
        makeIniSettings({
          general: {
            ...baseIni.general,
            closeToTray: true,
            flashOnboardingCompleted: false,
          },
          automation: {
            ...baseIni.automation,
            flashKey: "D",
            patch48hProtection: true,
          },
          navigation: {
            ...baseIni.navigation,
            rankedFilterRegion: "kr",
          },
        })
      );
      await iniDeferred.promise;
    });

    await waitFor(() => {
      expect(result.current.preferencesReady).toBe(true);
    });

    expect(result.current.preferences.flashKey).toBe("F");
    expect(result.current.preferences.patch48hProtection).toBe(false);
    expect(result.current.needsFlashOnboarding).toBe(false);
    expect(result.current.closeToTray).toBe(true);
    expect(result.current.navigationState?.rankedFilterRegion).toBe("kr");
  });

  it("awaits syncUserPreferences before firing onPatchProtectionChange and ignores superseded toggles", async () => {
    const onPatchProtectionChange = vi.fn();
    const { result } = renderHook(() => usePreferences(undefined, onPatchProtectionChange));

    await waitFor(() => {
      expect(result.current.preferencesReady).toBe(true);
    });

    const firstSync = deferred<void>();
    const secondSync = deferred<void>();
    vi.mocked(settingsIpc.syncUserPreferences)
      .mockReturnValueOnce(firstSync.promise)
      .mockReturnValueOnce(secondSync.promise);

    act(() => {
      result.current.updatePreference("patch48hProtection", false);
    });

    expect(result.current.preferences.patch48hProtection).toBe(false);
    expect(settingsIpc.syncUserPreferences).toHaveBeenCalledTimes(1);
    expect(onPatchProtectionChange).not.toHaveBeenCalled();

    act(() => {
      result.current.updatePreference("patch48hProtection", true);
    });

    expect(result.current.preferences.patch48hProtection).toBe(true);
    expect(settingsIpc.syncUserPreferences).toHaveBeenCalledTimes(2);
    expect(onPatchProtectionChange).not.toHaveBeenCalled();

    await act(async () => {
      firstSync.resolve(undefined);
      await firstSync.promise;
    });
    expect(onPatchProtectionChange).not.toHaveBeenCalled();

    await act(async () => {
      secondSync.resolve(undefined);
      await secondSync.promise;
    });
    expect(onPatchProtectionChange).toHaveBeenCalledTimes(1);
    expect(onPatchProtectionChange).toHaveBeenCalledWith(true);
  });

  it("keeps committedLocale behind optimistic locale until setLocale resolves", async () => {
    const onLocaleChange = vi.fn();
    const { result } = renderHook(() => usePreferences(undefined, undefined, onLocaleChange));

    await waitFor(() => {
      expect(result.current.preferencesReady).toBe(true);
    });

    expect(result.current.locale).toBe("pt_BR");
    expect(result.current.committedLocale).toBe("pt_BR");

    const enSync = deferred<void>();
    const enLocale = deferred<void>();
    vi.mocked(settingsIpc.syncUserPreferences).mockReturnValueOnce(enSync.promise);
    vi.mocked(settingsIpc.setLocale).mockReturnValueOnce(enLocale.promise);

    act(() => {
      result.current.changeLanguage("en_US");
    });

    expect(result.current.locale).toBe("en_US");
    expect(result.current.committedLocale).toBe("pt_BR");
    expect(onLocaleChange).not.toHaveBeenCalled();

    await act(async () => {
      enSync.resolve(undefined);
      await enSync.promise;
    });
    expect(result.current.committedLocale).toBe("pt_BR");
    expect(onLocaleChange).not.toHaveBeenCalled();

    await act(async () => {
      enLocale.resolve(undefined);
      await enLocale.promise;
    });
    expect(result.current.committedLocale).toBe("en_US");
    expect(onLocaleChange).toHaveBeenCalledTimes(1);
    expect(onLocaleChange).toHaveBeenCalledWith("en_US");
  });

  it("ignores stale setLocale responses for committedLocale when language changes rapidly", async () => {
    const onLocaleChange = vi.fn();
    const { result } = renderHook(() => usePreferences(undefined, undefined, onLocaleChange));

    await waitFor(() => {
      expect(result.current.preferencesReady).toBe(true);
    });

    const firstLocale = deferred<void>();
    const secondLocale = deferred<void>();
    vi.mocked(settingsIpc.setLocale)
      .mockReturnValueOnce(firstLocale.promise)
      .mockReturnValueOnce(secondLocale.promise);

    act(() => {
      result.current.changeLanguage("en_US");
      result.current.changeLanguage("pt_BR");
    });

    expect(result.current.locale).toBe("pt_BR");
    expect(result.current.committedLocale).toBe("pt_BR");

    await act(async () => {
      firstLocale.resolve(undefined);
      await firstLocale.promise;
    });
    expect(result.current.committedLocale).toBe("pt_BR");
    expect(onLocaleChange).not.toHaveBeenCalled();

    await act(async () => {
      secondLocale.resolve(undefined);
      await secondLocale.promise;
    });
    expect(result.current.committedLocale).toBe("pt_BR");
    expect(onLocaleChange).toHaveBeenCalledTimes(1);
    expect(onLocaleChange).toHaveBeenCalledWith("pt_BR");
  });
});
