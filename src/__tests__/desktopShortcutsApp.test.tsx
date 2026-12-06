import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import App from "../App";
import { defaultAppInvokeMock, mockAhriBuild, resetMockAppSettings } from "./appTestFixtures";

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
    return defaultAppInvokeMock(cmd, args);
  }),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn().mockImplementation(() => Promise.resolve(() => {})),
}));

describe("App desktop keyboard and mouse shortcuts", () => {
  beforeEach(() => {
    resetMockAppSettings();
  });

  it("switches tabs with Ctrl+1..6, focuses active search with / and Ctrl+K, and returns from build with Alt+Left and Mouse Back", async () => {
    render(<App />);

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("get_hardware_acceleration_status");
      expect(screen.getByTestId("profile-waiting-client")).toBeInTheDocument();
    });

    // `/` on Perfil does not steal focus to an inactive tab's SearchInput
    fireEvent.keyDown(window, { key: "/" });
    expect(document.activeElement).not.toHaveAttribute("data-search-input");

    // Ctrl+3 switches to Ranqueada and `/` focuses Ranked search
    fireEvent.keyDown(window, { key: "3", ctrlKey: true });
    expect(screen.getByRole("button", { name: /^ranqueada$/i })).toHaveAttribute("aria-current", "page");

    const rankedSearch = screen.getByLabelText("Buscar campeão na Ranqueada");
    fireEvent.keyDown(window, { key: "/" });
    expect(document.activeElement).toBe(rankedSearch);

    // Shortcuts are ignored while SearchInput is focused
    fireEvent.keyDown(rankedSearch, { key: "1", ctrlKey: true });
    expect(screen.getByRole("button", { name: /^ranqueada$/i })).toHaveAttribute("aria-current", "page");

    // Blur search, verify Ctrl+K refocuses it
    (rankedSearch as HTMLInputElement).blur();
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
      expect(invoke).toHaveBeenCalledWith("get_arena_tier_list", { patch: null });
    });
    fireEvent.keyDown(window, { key: "5", ctrlKey: true });
    expect(screen.getByRole("button", { name: /^aram$/i })).toHaveAttribute("aria-current", "page");
    fireEvent.keyDown(window, { key: "2", ctrlKey: true });
    expect(screen.getByRole("button", { name: /^runas$/i })).toHaveAttribute("aria-current", "page");
    fireEvent.keyDown(window, { key: "1", ctrlKey: true });
    expect(screen.getByRole("button", { name: /^perfil$/i })).toHaveAttribute("aria-current", "page");

    // Ctrl+6 switches to Configurações; opening PatchProtectionModal blocks shortcuts
    fireEvent.keyDown(window, { key: "6", ctrlKey: true });
    expect(screen.getByRole("button", { name: /^configurações$/i })).toHaveAttribute("aria-current", "page");

    fireEvent.click(screen.getByTestId("patch-48h-protection-toggle"));
    expect(screen.getByTestId("patch-48h-protection-warning")).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "1", ctrlKey: true });
    expect(screen.getByRole("button", { name: /^configurações$/i })).toHaveAttribute("aria-current", "page");
  });
});
