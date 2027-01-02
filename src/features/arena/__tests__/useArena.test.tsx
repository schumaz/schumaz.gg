import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, renderHook, act, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import App from "../../../App";
import type { AppLocale, ArenaTierListResponse, ChampionBuild } from "../../../types";
import { arenaIpc } from "../../../services/ipc";
import { useArena } from "../useArena";
import { defaultAppInvokeMock, resetMockAppSettings } from "../../../__tests__/appTestFixtures";
import { mockArenaLuluBuild, mockArenaMasterYiBuild, mockArenaTierResponse } from "./arenaFixtures";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));

describe("ArenaTab App integration & repeated dock click", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    resetMockAppSettings();
    (listen as any).mockImplementation(async () => vi.fn());
    (invoke as any).mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
      if (cmd === "get_arena_tier_list") {
        return { ...mockArenaTierResponse, active_patch: (args?.patch as string | null) ?? mockArenaTierResponse.active_patch };
      }
      if (cmd === "get_arena_champion_build") return args?.championId === 117 ? mockArenaLuluBuild : mockArenaMasterYiBuild;
      return defaultAppInvokeMock(cmd, args);
    });
  });

  it("loads Arena tier list on dock click, opens detail, jumps via ally synergy, and returns on repeated Arena dock click", async () => {
    render(<App />);

    const arenaDockBtn = await screen.findByRole("button", { name: "Arena" });
    fireEvent.click(arenaDockBtn);

    const arenaView = await screen.findByTestId("view-arena");
    expect(arenaView).toHaveClass("active-tab");

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("get_arena_tier_list", { patch: null }, undefined);
      expect(within(arenaView).getByTestId("arena-champ-masteryi")).toBeInTheDocument();
    });

    // Open Master Yi detail
    fireEvent.click(within(arenaView).getByTestId("arena-champ-masteryi"));

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("get_arena_champion_build", {
        championId: 11,
        patch: null,
      }, undefined);
      expect(within(arenaView).getByTestId("arena-champion-detail")).toBeInTheDocument();
      expect(within(arenaView).getByText("Duelo Místico")).toBeInTheDocument();
    });

    // Ensure no LCU injection is triggered from read-only Arena tab consultation
    const injectedCalls = (invoke as any).mock.calls.filter(([cmd]: [string]) =>
      ["inject_item_set", "inject_rune_page", "inject_summoner_spells"].includes(cmd)
    );
    expect(injectedCalls).toHaveLength(0);

    // Clicking ally synergy partner Lulu jumps to Lulu's Arena detail
    fireEvent.click(within(arenaView).getByTestId("arena-synergy-117"));
    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("get_arena_champion_build", {
        championId: 117,
        patch: null,
      }, undefined);
      expect(within(arenaView).getByRole("heading", { name: "Lulu" })).toBeInTheDocument();
    });

    // Repeated click on Arena in NavigationDock returns to the tier list
    fireEvent.click(arenaDockBtn);
    await waitFor(() => {
      expect(within(arenaView).getByTestId("arena-tierlist-view")).toBeInTheDocument();
      expect(within(arenaView).queryByTestId("arena-champion-detail")).not.toBeInTheDocument();
    });
  });

  it("hydrates Arena patch and tier filters from NavigationState and persists changes via update_navigation_state without localStorage", async () => {
    resetMockAppSettings({
      navigation: {
        savedAramMode: null, profileMatchModeFilter: "all", aramMayhemLastChampion: null,
        rankedFilterRegion: "global", rankedFilterTier: "emerald_plus", rankedFilterLane: "all",
        rankedFilterPatch: null, rankedChampionTierFilter: "all", arenaFilterPatch: "16.21",
        arenaChampionTierFilter: "1", lastSummonerId: null, favoriteChampions: [],
      },
    });

    render(<App />);

    const arenaDockBtn = await screen.findByRole("button", { name: "Arena" });
    fireEvent.click(arenaDockBtn);

    const arenaView = await screen.findByTestId("view-arena");
    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("get_arena_tier_list", { patch: "16.21" }, undefined);
      expect(within(arenaView).getByTestId("arena-champ-lulu")).toBeInTheDocument();
    });
    expect(within(arenaView).queryByTestId("arena-champ-masteryi")).not.toBeInTheDocument();

    fireEvent.click(within(arenaView).getByTestId("arena-filter-champ-tier"));
    fireEvent.click(within(screen.getByRole("listbox", { name: "Tier:" })).getByRole("option", { name: "OP" }));

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("update_navigation_state", {
        patch: { arenaChampionTierFilter: "0" },
      }, undefined);
    });

    fireEvent.click(within(arenaView).getByTestId("arena-filter-patch"));
    fireEvent.click(within(screen.getByRole("listbox", { name: "Patch:" })).getByRole("option", { name: "Patch 16.22 (Mais atual)" }));

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("update_navigation_state", {
        patch: { arenaFilterPatch: "16.22" },
      }, undefined);
    });

    expect(window.localStorage.getItem("schumaz.arena.filterPatch")).toBeNull();
    expect(window.localStorage.getItem("schumaz.arena.championTierFilter")).toBeNull();
  });

  it("marks Arena champion build stale when handlePatchProtectionChange occurs while inactive and refetches on return", async () => {
    const tierSpy = vi.spyOn(arenaIpc, "getArenaTierList").mockResolvedValue(mockArenaTierResponse);
    const buildSpy = vi.spyOn(arenaIpc, "getArenaChampionBuild").mockResolvedValue(mockArenaMasterYiBuild);

    const { result, rerender } = renderHook(
      ({ isActive, protection }: { isActive: boolean; protection: boolean }) =>
        useArena(isActive, protection, "pt_BR"),
      { initialProps: { isActive: true, protection: true } }
    );

    await waitFor(() => expect(tierSpy).toHaveBeenCalledTimes(1));

    act(() => {
      result.current.handlePatchChange("16.22");
      result.current.selectChampion(mockArenaTierResponse.champions[0]);
    });
    await waitFor(() => expect(buildSpy).toHaveBeenCalledWith(11, "16.22"));

    rerender({ isActive: false, protection: true });
    act(() => {
      result.current.handlePatchProtectionChange();
    });
    rerender({ isActive: false, protection: false });
    expect(buildSpy).toHaveBeenCalledTimes(1);

    rerender({ isActive: true, protection: false });
    await waitFor(() => {
      expect(buildSpy).toHaveBeenCalledTimes(2);
      expect(buildSpy).toHaveBeenLastCalledWith(11, null);
    });
  });

  it("guards stale tier list responses after cache hit, resets tierError on locale switch, and resets loading on invalidateCache", async () => {
    let rejectPatchB!: (reason?: unknown) => void;
    let resolveStaleTier!: (value: ArenaTierListResponse) => void;
    let resolveStaleBuild!: (value: ChampionBuild) => void;
    const tierSpy = vi
      .spyOn(arenaIpc, "getArenaTierList")
      .mockResolvedValueOnce(mockArenaTierResponse)
      .mockImplementationOnce(() => new Promise((_, reject) => { rejectPatchB = reject; }))
      .mockRejectedValueOnce("Patch 16.20 failed")
      .mockResolvedValueOnce(mockArenaTierResponse)
      .mockImplementationOnce(() => new Promise((resolve) => { resolveStaleTier = resolve; }))
      .mockResolvedValueOnce(mockArenaTierResponse);
    const buildSpy = vi
      .spyOn(arenaIpc, "getArenaChampionBuild")
      .mockImplementationOnce(() => new Promise((resolve) => { resolveStaleBuild = resolve; }))
      .mockResolvedValueOnce(mockArenaMasterYiBuild);

    const { result, rerender } = renderHook(
      ({ isActive, locale }: { isActive: boolean; locale: AppLocale }) => useArena(isActive, true, locale),
      { initialProps: { isActive: true, locale: "pt_BR" as AppLocale } }
    );
    await waitFor(() => expect(result.current.tierData).toEqual(mockArenaTierResponse));

    act(() => { result.current.handlePatchChange("16.21"); });
    await waitFor(() => expect(result.current.tierLoading).toBe(true));

    act(() => { result.current.handlePatchChange(""); });
    await waitFor(() => expect(result.current.tierLoading).toBe(false));
    await act(async () => { rejectPatchB("Stale 16.21 error"); await Promise.resolve(); });
    expect(result.current.tierError).toBeNull();

    act(() => { result.current.handlePatchChange("16.20"); });
    await waitFor(() => expect(result.current.tierError).toBe("Patch 16.20 failed"));

    rerender({ isActive: true, locale: "en_US" });
    await waitFor(() => {
      expect(result.current.tierError).toBeNull();
      expect(tierSpy).toHaveBeenCalledTimes(4);
    });

    act(() => {
      result.current.handlePatchChange("16.19");
      result.current.selectChampion(mockArenaTierResponse.champions[0]);
    });
    await waitFor(() => {
      expect(result.current.tierLoading).toBe(true);
      expect(result.current.buildLoading).toBe(true);
    });

    rerender({ isActive: false, locale: "en_US" });
    act(() => { result.current.invalidateCache(); });
    expect(result.current.tierLoading).toBe(false);
    expect(result.current.buildLoading).toBe(false);

    await act(async () => {
      resolveStaleTier(mockArenaTierResponse);
      resolveStaleBuild(mockArenaMasterYiBuild);
      await Promise.resolve();
    });
    expect(result.current.tierData).toBeNull();
    expect(result.current.championBuild).toBeNull();

    rerender({ isActive: true, locale: "en_US" });
    await waitFor(() => {
      expect(tierSpy).toHaveBeenCalledTimes(6);
      expect(buildSpy).toHaveBeenCalledTimes(2);
    });
  });

  it("resets selectedBuildIndex when Arena patch filter or patch protection changes", async () => {
    const tierSpy = vi.spyOn(arenaIpc, "getArenaTierList").mockResolvedValue(mockArenaTierResponse);
    const buildSpy = vi.spyOn(arenaIpc, "getArenaChampionBuild").mockResolvedValue(mockArenaMasterYiBuild);
    const { result } = renderHook(() => useArena(true, true, "pt_BR"));
    await waitFor(() => expect(tierSpy).toHaveBeenCalledTimes(1));

    act(() => { result.current.selectChampion(mockArenaTierResponse.champions[0]); });
    await waitFor(() => expect(buildSpy).toHaveBeenCalledTimes(1));

    act(() => { result.current.setSelectedBuildIndex(2); });
    expect(result.current.selectedBuildIndex).toBe(2);
    act(() => { result.current.handleDetailFilterChange("tier", "diamond_plus"); });
    expect(result.current.selectedBuildIndex).toBe(2);
    act(() => { result.current.handleDetailFilterChange("patch", "16.21"); });
    expect(result.current.selectedBuildIndex).toBe(0);
    await waitFor(() => expect(buildSpy).toHaveBeenCalledTimes(2));

    act(() => { result.current.setSelectedBuildIndex(1); });
    act(() => { result.current.handlePatchProtectionChange(); });
    expect(result.current.selectedBuildIndex).toBe(0);
    await waitFor(() => expect(buildSpy).toHaveBeenCalledTimes(3));
  });
});
