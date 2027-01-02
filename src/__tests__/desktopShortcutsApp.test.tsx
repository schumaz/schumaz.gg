import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import App from "../App";
import { defaultAppInvokeMock, mockAhriBuild, resetMockAppSettings } from "./appTestFixtures";
import { mockProfile, mockSummoner } from "../features/profile/__tests__/profileFixtures";

let mockProfileOnline = false;

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn().mockImplementation((cmd: string, args?: Record<string, unknown>) => {
    if (cmd === "get_ranked_tier_list") {
      return Promise.resolve({
        active_patch: "15.10",
        available_patches: ["15.10"],
        patch_fallback_applied: false,
        patch_protection_remaining_hours: null,
        champions: [
          {
            id: 103,
            key: "ahri",
            name: "Ahri",
            icon_url: "https://ddragon.leagueoflegends.com/cdn/15.10.1/img/champion/Ahri.png",
            lane: "mid",
            tier: 1,
            rank: 1,
            overall_rank: 1,
            win_rate: 52.1,
            pick_rate: 8.4,
            ban_rate: 3.2,
          },
        ],
      });
    }
    if (cmd === "get_ranked_champion_build") {
      return Promise.resolve(mockAhriBuild);
    }
    if (cmd === "get_arena_tier_list") {
      return Promise.resolve({ active_patch: "15.10", available_patches: ["15.10"], patch_fallback_applied: false, patch_protection_remaining_hours: null, champions: [] });
    }
    if (cmd === "get_aram_tier_list") {
      return Promise.resolve([
        {
          id: 103,
          key: "ahri",
          name: "Ahri",
          icon_url: "https://ddragon.leagueoflegends.com/cdn/15.10.1/img/champion/Ahri.png",
          tier: 0,
          rank: 1,
          win_rate: 54.2,
          pick_rate: 7.1,
        },
      ]);
    }
    if (cmd === "get_aram_mayhem_augments") {
      return Promise.resolve([
        {
          id: 9001,
          name: "Poro King's Favor",
          icon_url: "https://ddragon.leagueoflegends.com/cdn/15.10.1/img/spell/SummonerFlash.png",
          rarity: "prismatic",
          tier: 0,
          win_rate: 56.4,
          pick_rate: 12.1,
          performance_rate: 1.5,
        },
      ]);
    }
    if (cmd === "get_summoner_status" && mockProfileOnline) {
      return Promise.resolve(mockSummoner);
    }
    if (cmd === "get_player_profile" && mockProfileOnline) {
      return Promise.resolve(mockProfile);
    }
    return defaultAppInvokeMock(cmd, args);
  }),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn().mockImplementation(() => Promise.resolve(() => {})),
}));

describe("App desktop keyboard and mouse shortcuts", () => {
  beforeEach(() => {
    mockProfileOnline = false;
    resetMockAppSettings();
  });

  it("switches tabs with Ctrl+1..6, focuses active search with / and Ctrl+K, and returns from build with Alt+Left and Mouse Back", async () => {
    render(<App />);

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("get_hardware_acceleration_status", undefined, undefined);
      expect(screen.getByTestId("profile-waiting-client")).toBeInTheDocument();
    });

    // `/` on Perfil does not steal focus to an inactive tab's SearchInput
    fireEvent.keyDown(window, { key: "/" });
    expect(document.activeElement).not.toHaveAttribute("data-search-input");

    // Ctrl+3 switches to Ranqueada and `/` focuses Ranked search
    fireEvent.keyDown(window, { key: "3", ctrlKey: true });
    expect(screen.getByRole("button", { name: /^ranqueada$/i })).toHaveAttribute("aria-current", "page");

    const rankedSearch = await screen.findByLabelText("Buscar campeão na Ranqueada");
    fireEvent.keyDown(window, { key: "/" });
    expect(document.activeElement).toBe(rankedSearch);

    // Ctrl+1..6 still switches tabs while SearchInput is focused, and blurs search
    fireEvent.keyDown(rankedSearch, { key: "1", ctrlKey: true });
    expect(screen.getByRole("button", { name: /^perfil$/i })).toHaveAttribute("aria-current", "page");
    expect(document.activeElement).not.toBe(rankedSearch);

    // Return to Ranqueada and verify Ctrl+K focuses search again
    fireEvent.keyDown(window, { key: "3", ctrlKey: true });
    expect(screen.getByRole("button", { name: /^ranqueada$/i })).toHaveAttribute("aria-current", "page");
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    expect(document.activeElement).toBe(rankedSearch);
    (rankedSearch as HTMLInputElement).blur();

    // Open Ahri build and return to Tier List via Alt+ArrowLeft
    const ahriRow = await screen.findByTestId("ranked-champ-mid-ahri");
    fireEvent.click(ahriRow);
    await waitFor(() => {
      expect(screen.getByTestId("ranked-champion-detail")).toBeInTheDocument();
    });

    fireEvent.keyDown(window, { key: "ArrowLeft", altKey: true });
    await waitFor(() => {
      expect(screen.getByTestId("ranked-tierlist-view")).toBeInTheDocument();
    });

    // Open Ahri build again and return to Tier List via Mouse Back (button 3)
    fireEvent.click(await screen.findByTestId("ranked-champ-mid-ahri"));
    await waitFor(() => {
      expect(screen.getByTestId("ranked-champion-detail")).toBeInTheDocument();
    });

    fireEvent.mouseUp(window, { button: 3 });
    await waitFor(() => {
      expect(screen.getByTestId("ranked-tierlist-view")).toBeInTheDocument();
    });

    // Verify remaining Ctrl+1..6 tab shortcuts
    fireEvent.keyDown(window, { key: "4", ctrlKey: true });
    expect(screen.getByRole("button", { name: /^arena$/i })).toHaveAttribute("aria-current", "page");
    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("get_arena_tier_list", { patch: null }, undefined);
    });
    fireEvent.keyDown(window, { key: "5", ctrlKey: true });
    expect(screen.getByRole("button", { name: /^aram$/i })).toHaveAttribute("aria-current", "page");

    // Open ARAM Desordem build panel and return to augments via Alt+ArrowLeft and Mouse Back
    fireEvent.click(await screen.findByTestId("aram-choose-mayhem"));
    fireEvent.click(await screen.findByTestId("mayhem-champ-ahri"));

    const augmentsTab = await screen.findByTestId("mayhem-tab-augments");
    const buildTab = screen.getByTestId("mayhem-tab-build");
    fireEvent.click(buildTab);
    expect(buildTab).toHaveAttribute("aria-selected", "true");

    fireEvent.keyDown(window, { key: "ArrowLeft", altKey: true });
    await waitFor(() => {
      expect(augmentsTab).toHaveAttribute("aria-selected", "true");
    });

    fireEvent.click(buildTab);
    expect(buildTab).toHaveAttribute("aria-selected", "true");
    fireEvent.mouseUp(window, { button: 3 });
    await waitFor(() => {
      expect(augmentsTab).toHaveAttribute("aria-selected", "true");
    });

    fireEvent.keyDown(window, { key: "2", ctrlKey: true });
    expect(screen.getByRole("button", { name: /^runas$/i })).toHaveAttribute("aria-current", "page");
    fireEvent.keyDown(window, { key: "1", ctrlKey: true });
    expect(screen.getByRole("button", { name: /^perfil$/i })).toHaveAttribute("aria-current", "page");

    // Ctrl+6 switches to Configurações; opening PatchProtectionModal blocks shortcuts
    fireEvent.keyDown(window, { key: "6", ctrlKey: true });
    expect(screen.getByRole("button", { name: /^configurações$/i })).toHaveAttribute("aria-current", "page");

    fireEvent.click(await screen.findByTestId("patch-48h-protection-toggle"));
    expect(await screen.findByTestId("patch-48h-protection-warning")).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "1", ctrlKey: true });
    expect(screen.getByRole("button", { name: /^configurações$/i })).toHaveAttribute("aria-current", "page");
  });

  it("focuses Profile search via / and Ctrl+K in Matches/Masteries sub-tabs, returns to Overview via Alt+Left/Mouse Back, and respects blocking modals", async () => {
    mockProfileOnline = true;
    render(<App />);

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("get_hardware_acceleration_status", undefined, undefined);
      expect(screen.getByTestId("profile-loaded")).toBeInTheDocument();
    });

    // Overview sub-tab has no search input
    fireEvent.keyDown(window, { key: "/" });
    expect(document.activeElement).not.toHaveAttribute("data-search-input");

    // Switch to Matches sub-tab: `/` and Ctrl+K focus match search
    fireEvent.click(screen.getByTestId("profile-subtab-matches"));
    const profileSearch = (await screen.findByLabelText("Filtrar partidas por campeão")) as HTMLInputElement;
    fireEvent.keyDown(window, { key: "/" });
    expect(document.activeElement).toBe(profileSearch);

    fireEvent.change(profileSearch, { target: { value: "Zed" } });
    expect(screen.getAllByTestId(/^match-item-/)).toHaveLength(5);

    // Escape clears then blurs, Ctrl+K re-focuses, and Alt+ArrowLeft returns to Overview
    fireEvent.keyDown(profileSearch, { key: "Escape" });
    expect(profileSearch.value).toBe("");
    fireEvent.keyDown(profileSearch, { key: "Escape" });
    expect(document.activeElement).not.toBe(profileSearch);

    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    expect(document.activeElement).toBe(profileSearch);
    fireEvent.keyDown(profileSearch, { key: "Escape" });
    fireEvent.keyDown(window, { key: "ArrowLeft", altKey: true });
    expect(screen.getByTestId("profile-subpanel-overview")).toBeInTheDocument();

    // Switch to Masteries sub-tab: `/` focuses mastery search, Mouse Back returns to Overview
    fireEvent.click(screen.getByTestId("profile-subtab-masteries"));
    expect(await screen.findByTestId("profile-masteries-view")).toBeInTheDocument();
    expect(screen.queryByTestId("profile-masteries-modal")).not.toBeInTheDocument();
    const masterySearch = screen.getByLabelText("Buscar campeão por nome") as HTMLInputElement;
    fireEvent.keyDown(window, { key: "/" });
    expect(document.activeElement).toBe(masterySearch);
    fireEvent.keyDown(masterySearch, { key: "Escape" });
    fireEvent.mouseUp(window, { button: 3 });
    expect(screen.getByTestId("profile-subpanel-overview")).toBeInTheDocument();
  });
});
