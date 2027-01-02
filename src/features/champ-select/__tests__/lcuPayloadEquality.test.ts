import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BuildInjected, ChampSelectedPayload } from "../../../types";
import { buildIpc } from "../../../services/ipc";
import { subscribeToLcuEvents, type LcuListenersContext } from "../lcuEventListeners";
import { isSameBuildInjected, isSameChampSelectedPayload } from "../lcuPayloadEquality";
import { applyBuildInjectedReport } from "../lcuSnapshotHydration";
import { baseBuild } from "./lcuEventsFixtures";

let champSelectedHandler: ((payload: ChampSelectedPayload) => void | Promise<void>) | undefined;

vi.mock("../../../services/ipc", () => ({
  lcuIpc: {
    onLcuConnected: vi.fn().mockResolvedValue(() => {}),
    onLcuDisconnected: vi.fn().mockResolvedValue(() => {}),
    onChampSelected: vi.fn().mockImplementation((cb) => {
      champSelectedHandler = cb;
      return Promise.resolve(() => {});
    }),
    onChampSelectEnded: vi.fn().mockResolvedValue(() => {}),
    onChampSelectReconciled: vi.fn().mockResolvedValue(() => {}),
    onGameflowPhaseChanged: vi.fn().mockResolvedValue(() => {}),
    onMatchEnded: vi.fn().mockResolvedValue(() => {}),
  },
  buildIpc: {
    onRecommendedBuild: vi.fn().mockResolvedValue(() => {}),
    getRecommendedBuildForChampion: vi.fn(),
    updateBuildFilters: vi.fn(),
  },
  injectorIpc: {
    onBuildInjected: vi.fn().mockResolvedValue(() => {}),
  },
}));

function createContext(): LcuListenersContext {
  return {
    activeChampIdRef: { current: null },
    champSelectRef: { current: null },
    buildRef: { current: null },
    latestFetchSeqRef: { current: 0 },
    activeLoadingSeqRef: { current: 0 },
    lobbySlotSeqRef: { current: 0 },
    expectedLobbySlotRef: { current: null },
    hasAutoNavigatedRef: { current: false },
    gameflowPhaseRef: { current: "" },
    onChampionPulledRef: { current: vi.fn() },
    onMatchEndedRef: { current: vi.fn() },
    setSummoner: vi.fn(),
    setChampSelect: vi.fn(),
    setBuild: vi.fn(),
    setGameflowPhase: vi.fn(),
    setSpellsInverted: vi.fn(),
    setSelectedSpellPairIndex: vi.fn(),
    setSelectedRunePageIndex: vi.fn(),
    setSelectedBuildIndex: vi.fn(),
    setInjectionReportsByChamp: vi.fn(),
    setLoading: vi.fn(),
    setErrorMsg: vi.fn(),
  };
}

const basePayload: ChampSelectedPayload = {
  champion_id: 18,
  queue_id: 420,
  queue_mode: "SummonersRift",
  locked_in: false,
  assigned_position: "bottom",
  is_lobby_preselect: true,
  active_slot_index: 0,
  lobby_slots: [
    {
      slot_index: 0,
      champion_id: 18,
      champion_name: "Tristana",
      champion_icon_url: "https://example.com/tristana.png",
      assigned_position: "bottom",
    },
  ],
};

const baseReport: BuildInjected = {
  champion_name: "Tristana",
  runes_injected: true,
  spells_injected: true,
  items_injected: false,
  message: "Applied",
};

describe("lcuPayloadEquality & listener deduplication (MED-09.1)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    champSelectedHandler = undefined;
  });

  it("compares ChampSelectedPayload structurally including lobby_slots and optional defaults", () => {
    expect(isSameChampSelectedPayload(null, null)).toBe(true);
    expect(isSameChampSelectedPayload(basePayload, null)).toBe(false);
    expect(isSameChampSelectedPayload(basePayload, { ...basePayload, lobby_slots: [{ ...basePayload.lobby_slots![0] }] })).toBe(true);
    expect(
      isSameChampSelectedPayload(
        { champion_id: 18, queue_id: 450, queue_mode: "Aram", locked_in: true },
        {
          champion_id: 18,
          queue_id: 450,
          queue_mode: "Aram",
          locked_in: true,
          assigned_position: null,
          is_lobby_preselect: false,
          active_slot_index: null,
          lobby_slots: [],
        }
      )
    ).toBe(true);
    expect(isSameChampSelectedPayload(basePayload, { ...basePayload, locked_in: true })).toBe(false);
    expect(
      isSameChampSelectedPayload(basePayload, {
        ...basePayload,
        lobby_slots: [{ ...basePayload.lobby_slots![0], champion_id: 103 }],
      })
    ).toBe(false);
    expect(isSameChampSelectedPayload(basePayload, { ...basePayload, lobby_slots: [] })).toBe(false);
  });

  it("compares BuildInjected reports structurally", () => {
    expect(isSameBuildInjected(undefined, null)).toBe(false);
    expect(isSameBuildInjected(baseReport, baseReport)).toBe(true);
    expect(isSameBuildInjected(baseReport, { ...baseReport })).toBe(true);
    expect(isSameBuildInjected(baseReport, { ...baseReport, items_injected: true })).toBe(false);
    expect(isSameBuildInjected(baseReport, { ...baseReport, message: "Updated" })).toBe(false);
  });

  it("skips setChampSelect in onChampSelected for structurally identical payloads", async () => {
    vi.mocked(buildIpc.getRecommendedBuildForChampion).mockResolvedValue(baseBuild);
    const ctx = createContext();
    const sub = subscribeToLcuEvents(ctx);
    await sub.ready;

    await champSelectedHandler?.(basePayload);
    expect(ctx.setChampSelect).toHaveBeenCalledTimes(1);

    await champSelectedHandler?.({
      ...basePayload,
      lobby_slots: [{ ...basePayload.lobby_slots![0] }],
    });
    expect(ctx.setChampSelect).toHaveBeenCalledTimes(1);

    await champSelectedHandler?.({ ...basePayload, locked_in: true });
    expect(ctx.setChampSelect).toHaveBeenCalledTimes(2);
    sub.unlisten();
  });

  it("preserves injectionReportsByChamp reference in applyBuildInjectedReport for identical reports", () => {
    const ctx = createContext();
    ctx.activeChampIdRef.current = baseBuild.champion_id;
    ctx.buildRef.current = baseBuild;

    let state: Record<string, BuildInjected> = {};
    ctx.setInjectionReportsByChamp = vi.fn((updater) => {
      state = typeof updater === "function" ? updater(state) : updater;
    });

    applyBuildInjectedReport(ctx, baseReport);
    const firstState = state;
    expect(firstState.Tristana).toEqual(baseReport);

    applyBuildInjectedReport(ctx, { ...baseReport });
    expect(state).toBe(firstState);

    applyBuildInjectedReport(ctx, { ...baseReport, items_injected: true });
    expect(state).not.toBe(firstState);
    expect(state.Tristana.items_injected).toBe(true);
  });
});
