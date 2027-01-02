import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { useLcuEvents } from "../useLcuEvents";
import type { ActiveChampSelectSnapshot, ChampionBuild, ChampSelectedPayload } from "../../../types";
import { baseBuild } from "./lcuEventsFixtures";

let listeners: Record<string, (event: { payload: unknown }) => void> = {};
let fetchBuildHandler: (args?: Record<string, unknown>) => Promise<ChampionBuild>;
let lobbySlotHandler: (slotIndex: number) => Promise<ActiveChampSelectSnapshot | null>;

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn().mockImplementation((cmd: string, args?: Record<string, unknown>) => {
    if (cmd === "get_recommended_build_for_champion" || cmd === "update_build_filters") {
      return fetchBuildHandler(args);
    }
    if (cmd === "select_lobby_preselect_slot") {
      return lobbySlotHandler(Number(args?.slotIndex ?? 0));
    }
    if (cmd === "get_active_champ_select_snapshot") {
      return Promise.resolve({ gameflow_phase: null, champ_selected: null, build: null });
    }
    return Promise.resolve(null);
  }),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn().mockImplementation((event: string, cb: (payload: unknown) => void) => {
    listeners[event] = cb;
    return Promise.resolve(() => {
      delete listeners[event];
    });
  }),
}));

const ahriBuild: ChampionBuild = {
  ...baseBuild,
  champion_id: 103,
  champion_name: "Ahri",
  active_position: "mid",
};

const jinxBuild: ChampionBuild = {
  ...baseBuild,
  champion_id: 222,
  champion_name: "Jinx",
  active_position: "adc",
};

describe("useLcuEvents loading and fallback on champion/slot switch (MED-03.4)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    listeners = {};
    fetchBuildHandler = () => Promise.resolve({ ...ahriBuild });
    lobbySlotHandler = () => Promise.resolve(null);
  });

  it("activates loading on champion switch and prevents stale fetch from clearing newer champion loading", async () => {
    const resolvers: Record<number, (b: ChampionBuild) => void> = {};
    fetchBuildHandler = (args) =>
      new Promise<ChampionBuild>((resolve) => {
        resolvers[Number(args?.championId ?? 0)] = resolve;
      });

    const { result } = renderHook(() => useLcuEvents("D"));
    await waitFor(() => {
      expect(listeners["champ-selected"]).toBeDefined();
      expect(listeners["recommended-build"]).toBeDefined();
    });

    await act(async () => {
      listeners["gameflow-phase-changed"]({ payload: "ChampSelect" });
      listeners["champ-selected"]({
        payload: {
          champion_id: 103,
          queue_id: 420,
          queue_mode: "SummonersRift",
          locked_in: true,
          assigned_position: "mid",
        },
      });
    });

    expect(result.current.loading).toBe(true);

    // Switch to Jinx before Ahri finishes fetching.
    await act(async () => {
      listeners["champ-selected"]({
        payload: {
          champion_id: 222,
          queue_id: 420,
          queue_mode: "SummonersRift",
          locked_in: true,
          assigned_position: "adc",
        },
      });
    });
    expect(result.current.loading).toBe(true);

    // Stale Ahri response must not clear Jinx's loading state or overwrite build.
    await act(async () => {
      resolvers[103](ahriBuild);
      await Promise.resolve();
    });
    expect(result.current.loading).toBe(true);
    expect(result.current.build).toBeNull();

    await act(async () => {
      resolvers[222](jinxBuild);
      await Promise.resolve();
    });
    expect(result.current.loading).toBe(false);
    expect(result.current.build?.champion_id).toBe(222);
  });

  it("sets loading and falls back to fetchRecommendedPayloadBuild when lobby slot snapshot build mismatches next.champion_id", async () => {
    let resolveSlot!: (snap: ActiveChampSelectSnapshot | null) => void;
    let resolveFallback!: (build: ChampionBuild) => void;
    lobbySlotHandler = () =>
      new Promise<ActiveChampSelectSnapshot | null>((resolve) => {
        resolveSlot = resolve;
      });
    fetchBuildHandler = () =>
      new Promise<ChampionBuild>((resolve) => {
        resolveFallback = resolve;
      });

    const primaryPayload: ChampSelectedPayload = {
      champion_id: 103,
      queue_id: 480,
      queue_mode: "SummonersRift",
      locked_in: true,
      assigned_position: "mid",
      is_lobby_preselect: true,
      active_slot_index: 0,
    };
    const secondaryPayload: ChampSelectedPayload = {
      ...primaryPayload,
      champion_id: 222,
      assigned_position: "adc",
      active_slot_index: 1,
    };

    const { result } = renderHook(() => useLcuEvents("D"));
    await waitFor(() => {
      expect(listeners["champ-selected"]).toBeDefined();
      expect(listeners["recommended-build"]).toBeDefined();
    });

    await act(async () => {
      listeners["gameflow-phase-changed"]({ payload: "Lobby" });
      listeners["champ-selected"]({ payload: primaryPayload });
      listeners["recommended-build"]({ payload: ahriBuild });
    });
    expect(result.current.loading).toBe(false);

    let slotPromise!: Promise<void>;
    await act(async () => {
      slotPromise = result.current.handleSelectLobbySlot(1);
    });
    expect(result.current.loading).toBe(true);

    // Backend returns stale build for Ahri (103) while active slot switched to Jinx (222).
    await act(async () => {
      resolveSlot({
        gameflow_phase: "Lobby",
        champ_selected: secondaryPayload,
        build: ahriBuild,
      });
      await Promise.resolve();
    });

    expect(result.current.champSelect?.champion_id).toBe(222);
    expect(result.current.loading).toBe(true);
    expect(invoke).toHaveBeenCalledWith("get_recommended_build_for_champion", {
      championId: 222,
      queueId: 480,
    }, undefined);

    await act(async () => {
      resolveFallback(jinxBuild);
      await slotPromise;
    });

    expect(result.current.loading).toBe(false);
    expect(result.current.build?.champion_id).toBe(222);
  });
});
