import { StrictMode, type ReactNode } from "react";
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

function makeIniSettings(overrides: Partial<AppSettings> = {}): AppSettings {
  return {
    general: {
      language: "pt_BR",
      languageOnboardingCompleted: false,
      flashOnboardingCompleted: false,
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

const StrictWrapper = ({ children }: { children: ReactNode }) => (
  <StrictMode>{children}</StrictMode>
);

describe("usePreferences (MAX-10.1 StrictMode purity & ref-backed updates)", () => {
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
    vi.mocked(settingsIpc.completeFlashOnboarding).mockResolvedValue(ini);
  });

  it("fires IPC and callbacks exactly once per mutation under React.StrictMode", async () => {
    const onFlashKeyChange = vi.fn();
    const onPatchProtectionChange = vi.fn();
    const onLocaleChange = vi.fn();

    const { result } = renderHook(
      () => usePreferences(onFlashKeyChange, onPatchProtectionChange, onLocaleChange),
      { wrapper: StrictWrapper }
    );

    await waitFor(() => {
      expect(result.current.preferencesReady).toBe(true);
    });

    vi.mocked(settingsIpc.syncUserPreferences).mockClear();

    act(() => {
      result.current.updatePreference("patch48hProtection", false);
    });
    expect(settingsIpc.syncUserPreferences).toHaveBeenCalledTimes(1);
    expect(settingsIpc.syncUserPreferences).toHaveBeenLastCalledWith(
      expect.objectContaining({ patch48hProtection: false })
    );
    await waitFor(() => {
      expect(onPatchProtectionChange).toHaveBeenCalledTimes(1);
    });
    expect(onPatchProtectionChange).toHaveBeenCalledWith(false);

    act(() => {
      result.current.changeLanguage("en_US");
    });
    expect(settingsIpc.syncUserPreferences).toHaveBeenCalledTimes(2);
    expect(settingsIpc.syncUserPreferences).toHaveBeenLastCalledWith(
      expect.objectContaining({ language: "en_US", patch48hProtection: false })
    );
    expect(settingsIpc.setLocale).toHaveBeenCalledTimes(1);
    expect(settingsIpc.setLocale).toHaveBeenCalledWith("en_US");
    await waitFor(() => {
      expect(onLocaleChange).toHaveBeenCalledTimes(1);
    });
    expect(onLocaleChange).toHaveBeenCalledWith("en_US");

    act(() => {
      result.current.confirmLanguageOnboarding();
    });
    expect(settingsIpc.syncUserPreferences).toHaveBeenCalledTimes(3);
    expect(settingsIpc.completeLanguageOnboarding).toHaveBeenCalledTimes(1);
    expect(settingsIpc.completeLanguageOnboarding).toHaveBeenCalledWith("en_US");
    await waitFor(() => {
      expect(onLocaleChange).toHaveBeenCalledTimes(2);
    });

    act(() => {
      result.current.confirmFlashOnboarding();
    });
    expect(settingsIpc.syncUserPreferences).toHaveBeenCalledTimes(4);
    expect(settingsIpc.completeFlashOnboarding).toHaveBeenCalledTimes(1);
    expect(settingsIpc.completeFlashOnboarding).toHaveBeenCalledWith("D");
    expect(onFlashKeyChange).toHaveBeenCalledTimes(1);
    expect(onFlashKeyChange).toHaveBeenCalledWith("D");
  });

  it("computes sequential same-tick preference and onboarding updates from latest refs", async () => {
    const onFlashKeyChange = vi.fn();
    const onLocaleChange = vi.fn();

    const { result } = renderHook(
      () => usePreferences(onFlashKeyChange, undefined, onLocaleChange),
      { wrapper: StrictWrapper }
    );

    await waitFor(() => {
      expect(result.current.preferencesReady).toBe(true);
    });

    vi.mocked(settingsIpc.syncUserPreferences).mockClear();

    act(() => {
      result.current.updatePreference("autoInjectRunes", false);
      result.current.updatePreference("autoInjectSpells", false);
      result.current.previewOnboardingLocale("en_US");
      result.current.confirmLanguageOnboarding();
      result.current.previewOnboardingFlashKey("F");
      result.current.confirmFlashOnboarding();
    });

    expect(result.current.locale).toBe("en_US");
    expect(result.current.preferences).toMatchObject({
      autoInjectRunes: false,
      autoInjectSpells: false,
      language: "en_US",
      flashKey: "F",
    });
    expect(settingsIpc.completeLanguageOnboarding).toHaveBeenCalledWith("en_US");
    expect(settingsIpc.completeFlashOnboarding).toHaveBeenCalledWith("F");
    expect(settingsIpc.syncUserPreferences).toHaveBeenLastCalledWith(
      expect.objectContaining({
        autoInjectRunes: false,
        autoInjectSpells: false,
        language: "en_US",
        flashKey: "F",
      })
    );
    expect(onFlashKeyChange).toHaveBeenCalledWith("F");
    await waitFor(() => {
      expect(onLocaleChange).toHaveBeenCalledWith("en_US");
    });
  });

  it("invokes getHardwareAccelerationStatus in parallel with getAppSettings during init", async () => {
    let resolveSettings!: (s: AppSettings) => void;
    vi.mocked(settingsIpc.getAppSettings).mockReturnValueOnce(
      new Promise<AppSettings>((resolve) => { resolveSettings = resolve; })
    );

    const { result } = renderHook(() => usePreferences());

    expect(settingsIpc.getAppSettings).toHaveBeenCalledTimes(1);
    expect(settingsIpc.getHardwareAccelerationStatus).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveSettings(makeIniSettings());
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(result.current.preferencesReady).toBe(true);
    });
  });
});
