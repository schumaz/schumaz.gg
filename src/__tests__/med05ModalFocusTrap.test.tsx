import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import App from "../App";
import { SettingsTab } from "../features/settings/SettingsTab";
import { ProfileTab } from "../features/profile/ProfileTab";
import { ProfileMasteriesModal } from "../features/profile/ProfileMasteriesModal";
import { mockProfile, mockSummoner } from "../features/profile/__tests__/profileFixtures";
import { DEFAULT_PREFERENCES, type ChampionMasteryInfo } from "../types";
import {
  defaultAppInvokeMock,
  makeDefaultMockAppSettings,
  mockAhriBuild,
  resetMockAppSettings,
} from "./appTestFixtures";

let eventListeners: Record<string, (event: { payload: unknown }) => void> = {};

vi.mock("@tauri-apps/api/core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tauri-apps/api/core")>();
  return {
    ...actual,
    invoke: vi.fn().mockImplementation((cmd: string, args?: unknown) =>
      defaultAppInvokeMock(cmd, args as Record<string, unknown> | undefined)
    ),
  };
});

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn().mockImplementation((event: string, cb: (payload: unknown) => void) => {
    eventListeners[event] = cb;
    return Promise.resolve(() => {
      delete eventListeners[event];
    });
  }),
}));

describe("MED-05d Inactive Modal Closure & Accessible Focus Trap", () => {
  beforeEach(() => {
    eventListeners = {};
    vi.clearAllMocks();
    resetMockAppSettings();
    (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {
      convertFileSrc: (path: string) => path,
    };
    vi.mocked(invoke).mockImplementation((cmd: string, args?: unknown) => {
      if (cmd === "get_local_cache_info") {
        return Promise.resolve({
          totalBytes: 4 * 1024 * 1024,
          assetsBytes: 3 * 1024 * 1024,
          dataBytes: 1024 * 1024,
          fileCount: 10,
        });
      }
      return defaultAppInvokeMock(cmd, args as Record<string, unknown> | undefined);
    });
  });

  afterEach(() => {
    delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
  });

  it("closes ClearCacheModal when SettingsTab becomes inactive and traps Tab focus inside the modal", async () => {
    const { rerender } = render(
      <SettingsTab
        preferences={DEFAULT_PREFERENCES}
        onUpdatePreference={vi.fn()}
        isActive={true}
      />
    );

    const clearBtn = screen.getByTestId("settings-cache-clear-btn");
    await waitFor(() => {
      expect(clearBtn).toBeEnabled();
    });
    clearBtn.focus();
    fireEvent.click(clearBtn);

    const buildsBtn = screen.getByTestId("clear-cache-option-builds");
    const cancelBtn = screen.getByTestId("clear-cache-cancel-btn");
    expect(buildsBtn).toHaveFocus();

    fireEvent.keyDown(buildsBtn, { key: "Tab", shiftKey: true });
    expect(cancelBtn).toHaveFocus();
    fireEvent.keyDown(cancelBtn, { key: "Tab" });
    expect(buildsBtn).toHaveFocus();

    fireEvent.click(buildsBtn);
    const backBtn = screen.getByTestId("clear-cache-confirm-back-btn");
    const confirmBtn = screen.getByTestId("clear-cache-confirm-btn");
    expect(backBtn).toHaveFocus();
    fireEvent.keyDown(confirmBtn, { key: "Tab" });
    expect(backBtn).toHaveFocus();

    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.click(screen.getByTestId("clear-cache-cancel-btn"));
    expect(clearBtn).toHaveFocus();

    fireEvent.click(clearBtn);
    expect(screen.getByTestId("clear-cache-modal")).toBeInTheDocument();
    rerender(
      <SettingsTab
        preferences={DEFAULT_PREFERENCES}
        onUpdatePreference={vi.fn()}
        isActive={false}
      />
    );
    expect(screen.queryByTestId("clear-cache-modal")).not.toBeInTheDocument();
    expect(clearBtn).not.toHaveFocus();
  });

  it("traps focus inside PatchProtectionModal and ProfileMasteriesModal", () => {
    const { unmount } = render(
      <SettingsTab preferences={DEFAULT_PREFERENCES} onUpdatePreference={vi.fn()} />
    );

    const toggle = screen.getByTestId("patch-48h-protection-toggle");
    toggle.focus();
    fireEvent.click(toggle);

    const revertBtn = screen.getByTestId("patch-48h-revert-btn");
    const acceptBtn = screen.getByTestId("patch-48h-accept-btn");
    expect(revertBtn).toHaveFocus();
    fireEvent.keyDown(acceptBtn, { key: "Tab" });
    expect(revertBtn).toHaveFocus();
    fireEvent.keyDown(revertBtn, { key: "Tab", shiftKey: true });
    expect(acceptBtn).toHaveFocus();

    fireEvent.click(revertBtn);
    expect(toggle).toHaveFocus();
    unmount();

    const masteries: ChampionMasteryInfo[] = [
      {
        champion_id: 103,
        champion_name: "Ahri",
        champion_icon_url: "https://ddragon.leagueoflegends.com/cdn/16.22.1/img/champion/Ahri.png",
        champion_level: 10,
        champion_points: 120000,
      },
    ];
    render(<ProfileMasteriesModal masteries={masteries} onClose={vi.fn()} onSelectChampion={vi.fn()} />);
    const closeBtn = screen.getByTestId("profile-masteries-close-btn");
    const champCard = screen.getByTestId("mastery-catalog-item-103");
    expect(closeBtn).toHaveFocus();
    fireEvent.keyDown(champCard, { key: "Tab" });
    expect(closeBtn).toHaveFocus();
  });

  it("closes ClearCacheModal when LCU switches to Champ Select and traps focus during onboarding", async () => {
    const firstLaunchSettings = makeDefaultMockAppSettings();
    firstLaunchSettings.general.language = null;
    firstLaunchSettings.general.languageOnboardingCompleted = false;
    firstLaunchSettings.general.flashOnboardingCompleted = false;

    vi.mocked(invoke).mockImplementation((cmd: string, args?: unknown) => {
      const typedArgs = args as Record<string, unknown> | undefined;
      if (cmd === "get_app_settings") return Promise.resolve(firstLaunchSettings);
      if (cmd === "complete_language_onboarding") {
        firstLaunchSettings.general.language = (typedArgs?.locale as "pt_BR" | "en_US") ?? "en_US";
        firstLaunchSettings.general.languageOnboardingCompleted = true;
        return Promise.resolve(firstLaunchSettings);
      }
      if (cmd === "complete_flash_onboarding") {
        firstLaunchSettings.general.flashOnboardingCompleted = true;
        return Promise.resolve(firstLaunchSettings);
      }
      if (cmd === "get_local_cache_info") {
        return Promise.resolve({
          totalBytes: 4 * 1024 * 1024,
          assetsBytes: 3 * 1024 * 1024,
          dataBytes: 1024 * 1024,
          fileCount: 10,
        });
      }
      return defaultAppInvokeMock(cmd, typedArgs);
    });

    const { container } = render(<App />);

    const langPt = await screen.findByTestId("onboarding-lang-pt_BR");
    const langContinue = screen.getByTestId("onboarding-continue-btn");
    expect(container.querySelector(".tabs-viewport")).toHaveAttribute("aria-hidden", "true");
    expect(langPt).toHaveFocus();
    fireEvent.keyDown(langContinue, { key: "Tab" });
    expect(langPt).toHaveFocus();
    fireEvent.click(langContinue);

    const flashD = await screen.findByTestId("onboarding-flash-D");
    const flashContinue = screen.getByTestId("flash-onboarding-continue-btn");
    expect(flashD).toHaveFocus();
    fireEvent.keyDown(flashContinue, { key: "Tab" });
    expect(flashD).toHaveFocus();
    fireEvent.click(flashContinue);

    await waitFor(() => {
      expect(screen.queryByTestId("flash-onboarding-modal")).not.toBeInTheDocument();
    });
    expect(container.querySelector(".tabs-viewport")).not.toHaveAttribute("aria-hidden", "true");

    fireEvent.click(screen.getByRole("button", { name: /^(Settings|Configurações)$/i }));
    await waitFor(() => {
      expect(screen.getByTestId("settings-cache-clear-btn")).toBeEnabled();
    });

    fireEvent.click(screen.getByTestId("settings-cache-clear-btn"));
    expect(screen.getByTestId("clear-cache-modal")).toBeInTheDocument();

    act(() => {
      eventListeners["recommended-build"]({ payload: mockAhriBuild });
    });

    await waitFor(() => {
      expect(screen.queryByTestId("clear-cache-modal")).not.toBeInTheDocument();
    });
    expect(screen.getByTestId("view-runes")).toHaveClass("active-tab");
  });

  it("keeps ProfileMasteriesModal open when live summoner hydrates same account, and closes on tab switch or account change", () => {
    const props = { profile: mockProfile, loading: false, errorMsg: null, onRefresh: vi.fn(), isActive: true };
    const { rerender } = render(<ProfileTab summoner={null} {...props} />);

    fireEvent.click(screen.getByTestId("view-all-masteries-btn"));
    expect(screen.getByTestId("profile-masteries-modal")).toBeInTheDocument();

    rerender(<ProfileTab summoner={mockSummoner} {...props} />);
    expect(screen.getByTestId("profile-masteries-modal")).toBeInTheDocument();

    rerender(<ProfileTab summoner={mockSummoner} {...props} isActive={false} />);
    expect(screen.queryByTestId("profile-masteries-modal")).not.toBeInTheDocument();

    rerender(<ProfileTab summoner={mockSummoner} {...props} isActive={true} />);
    fireEvent.click(screen.getByTestId("view-all-masteries-btn"));
    expect(screen.getByTestId("profile-masteries-modal")).toBeInTheDocument();

    const otherSummoner = { ...mockSummoner, summonerId: 123456789 };
    rerender(<ProfileTab summoner={otherSummoner} {...props} profile={{ ...mockProfile, summoner: otherSummoner }} />);
    expect(screen.queryByTestId("profile-masteries-modal")).not.toBeInTheDocument();
  });
});
