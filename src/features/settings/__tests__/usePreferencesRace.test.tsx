import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AppSettings, HardwareAccelerationStatus } from "../../../types";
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
    general: {
      language: "pt_BR",
      languageOnboardingCompleted: true,
      flashOnboardingCompleted: true,
      closeToTray: false,
    },
    automation: {
      autoInjectRunes: true,
      autoInjectSpells: true,
      autoInjectItems: true,
      flashKey: "D",
      patch48hProtection: true,
      autoMarkDailyMissionsRead: true,
      language: "pt_BR",
    },
    profileAppearance: {
      profileBlurPercent: 10,
      wallpaperVisible: true,
    },
    graphics: {
      hardwareAcceleration: true,
    },
    window: {
      windowWidth: 1280,
      windowHeight: 720,
      windowX: null,
      windowY: null,
      windowMaximized: false,
      windowMonitor: null,
    },
    navigation: {
      savedAramMode: null,
      profileMatchModeFilter: "all",
      aramMayhemLastChampion: null,
      rankedFilterRegion: "global",
      rankedFilterTier: "emerald_plus",
      rankedFilterLane: "all",
      rankedFilterPatch: null,
      rankedChampionTierFilter: "all",
      arenaFilterPatch: null,
      arenaChampionTierFilter: "all",
      lastSummonerId: null,
      favoriteChampions: [],
    },
    ...overrides,
  };
}

describe("usePreferences sequence guards (MED-05.3)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    const ini = makeIniSettings();
    vi.mocked(settingsIpc.getAppSettings).mockResolvedValue(ini);
    vi.mocked(settingsIpc.getHardwareAccelerationStatus).mockResolvedValue({
      enabled: true,
      active_at_startup: true,
    });
    vi.mocked(settingsIpc.syncUserPreferences).mockResolvedValue(undefined);
  });

  it("ignores stale out-of-order responses for closeToTray, navigation, gpu, and locale", async () => {
    const onLocaleChange = vi.fn();
    const { result } = renderHook(() => usePreferences(undefined, undefined, onLocaleChange));

    await waitFor(() => {
      expect(result.current.preferencesReady).toBe(true);
    });

    const trayFirst = deferred<AppSettings>();
    const traySecond = deferred<AppSettings>();
    vi.mocked(settingsIpc.setCloseToTray)
      .mockReturnValueOnce(trayFirst.promise)
      .mockReturnValueOnce(traySecond.promise);

    act(() => {
      result.current.updateCloseToTray(true);
      result.current.updateCloseToTray(false);
    });
    expect(result.current.closeToTray).toBe(false);

    await act(async () => {
      traySecond.resolve(makeIniSettings({ general: { ...makeIniSettings().general, closeToTray: false } }));
      await traySecond.promise;
    });
    await act(async () => {
      trayFirst.resolve(makeIniSettings({ general: { ...makeIniSettings().general, closeToTray: true } }));
      await trayFirst.promise;
    });
    expect(result.current.closeToTray).toBe(false);

    const navFirst = deferred<AppSettings>();
    const navSecond = deferred<AppSettings>();
    vi.mocked(settingsIpc.updateNavigationState)
      .mockReturnValueOnce(navFirst.promise)
      .mockReturnValueOnce(navSecond.promise);

    act(() => {
      result.current.updateNavigationState({ rankedFilterRegion: "kr" });
      result.current.updateNavigationState({ rankedFilterRegion: "euw1" });
    });

    await act(async () => {
      navSecond.resolve(
        makeIniSettings({
          navigation: { ...makeIniSettings().navigation, rankedFilterRegion: "euw1" },
        })
      );
      await navSecond.promise;
    });
    await act(async () => {
      navFirst.resolve(
        makeIniSettings({
          navigation: { ...makeIniSettings().navigation, rankedFilterRegion: "kr" },
        })
      );
      await navFirst.promise;
    });
    expect(result.current.navigationState?.rankedFilterRegion).toBe("euw1");

    const gpuFirst = deferred<HardwareAccelerationStatus>();
    const gpuSecond = deferred<HardwareAccelerationStatus>();
    vi.mocked(settingsIpc.setHardwareAcceleration)
      .mockReturnValueOnce(gpuFirst.promise)
      .mockReturnValueOnce(gpuSecond.promise);

    act(() => {
      result.current.updateHardwareAcceleration(false);
      result.current.updateHardwareAcceleration(true);
    });

    await act(async () => {
      gpuSecond.resolve({ enabled: true, active_at_startup: true });
      await gpuSecond.promise;
    });
    await act(async () => {
      gpuFirst.resolve({ enabled: false, active_at_startup: true });
      await gpuFirst.promise;
    });
    expect(result.current.hardwareAcceleration).toBe(true);
    expect(result.current.gpuRestartRequired).toBe(false);

    const localeFirst = deferred<void>();
    const localeSecond = deferred<void>();
    vi.mocked(settingsIpc.setLocale)
      .mockReturnValueOnce(localeFirst.promise)
      .mockReturnValueOnce(localeSecond.promise);

    act(() => {
      result.current.changeLanguage("en_US");
      result.current.changeLanguage("pt_BR");
    });

    await act(async () => {
      localeSecond.resolve(undefined);
      await localeSecond.promise;
    });
    await act(async () => {
      localeFirst.resolve(undefined);
      await localeFirst.promise;
    });
    expect(onLocaleChange).toHaveBeenCalledTimes(1);
    expect(onLocaleChange).toHaveBeenCalledWith("pt_BR");
  });
});
