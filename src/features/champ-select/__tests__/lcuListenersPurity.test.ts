import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  ActiveChampSelectSnapshot,
  ChampionBuild,
  ChampSelectedPayload,
} from "../../../types";
import { buildIpc, lcuIpc } from "../../../services/ipc";
import { subscribeToLcuEvents, type LcuListenersContext } from "../lcuEventListeners";
import { hydrateActiveChampSelectSnapshot } from "../lcuSnapshotHydration";
import { baseBuild } from "./lcuEventsFixtures";

let champSelectedHandler: ((payload: ChampSelectedPayload) => void | Promise<void>) | undefined;
let recommendedBuildHandler: ((payload: ChampionBuild) => void) | undefined;
let champSelectEndedHandler: (() => void) | undefined;

vi.mock("../../../services/ipc", () => ({
  lcuIpc: {
    onLcuConnected: vi.fn().mockResolvedValue(() => {}),
    onLcuDisconnected: vi.fn().mockResolvedValue(() => {}),
    onChampSelected: vi.fn().mockImplementation((cb) => {
      champSelectedHandler = cb;
      return Promise.resolve(() => {});
    }),
    onChampSelectEnded: vi.fn().mockImplementation((cb) => {
      champSelectEndedHandler = cb;
      return Promise.resolve(() => {});
    }),
    onChampSelectReconciled: vi.fn().mockResolvedValue(() => {}),
    onGameflowPhaseChanged: vi.fn().mockResolvedValue(() => {}),
    onMatchEnded: vi.fn().mockResolvedValue(() => {}),
  },
  buildIpc: {
    onRecommendedBuild: vi.fn().mockImplementation((cb) => {
      recommendedBuildHandler = cb;
      return Promise.resolve(() => {});
    }),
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

const tristanaPayload: ChampSelectedPayload = {
  champion_id: 18,
  queue_id: 450,
  queue_mode: "Aram",
  locked_in: true,
  assigned_position: null,
};

const ahriPayload: ChampSelectedPayload = {
  champion_id: 103,
  queue_id: 450,
  queue_mode: "Aram",
  locked_in: true,
  assigned_position: null,
};

const ahriBuild: ChampionBuild = {
  ...baseBuild,
  champion_id: 103,
  champion_name: "Ahri",
};

describe("LCU event listeners & snapshot hydration state updater purity (MAX-10.2)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    champSelectedHandler = undefined;
    recommendedBuildHandler = undefined;
    champSelectEndedHandler = undefined;
  });

  it("passes plain values to setBuild and resets selections outside updaters in fetchBuildForPayload and onRecommendedBuild", async () => {
    vi.mocked(buildIpc.getRecommendedBuildForChampion).mockResolvedValueOnce(baseBuild);
    const ctx = createContext();
    const sub = subscribeToLcuEvents(ctx);
    await sub.ready;

    // 1. champ-selected triggers fetchBuildForPayload -> setBuild receives plain value, not a function
    await champSelectedHandler?.(tristanaPayload);

    expect(ctx.champSelectRef.current).toEqual(tristanaPayload);
    expect(ctx.setBuild).toHaveBeenCalledTimes(1);
    const firstSetBuildArg = vi.mocked(ctx.setBuild).mock.calls[0][0];
    expect(typeof firstSetBuildArg).not.toBe("function");
    expect(firstSetBuildArg).toEqual(baseBuild);

    // Clear selection reset mocks before testing same-champion vs different-champion recommended-build
    vi.mocked(ctx.setSelectedSpellPairIndex).mockClear();
    vi.mocked(ctx.setSelectedRunePageIndex).mockClear();
    vi.mocked(ctx.setSelectedBuildIndex).mockClear();
    vi.mocked(ctx.setBuild).mockClear();

    // 2. recommended-build for SAME champion must NOT reset selections or pass a functional updater
    recommendedBuildHandler?.({ ...baseBuild, active_tier: "diamond_plus" });

    expect(ctx.setBuild).toHaveBeenCalledTimes(1);
    expect(typeof vi.mocked(ctx.setBuild).mock.calls[0][0]).not.toBe("function");
    expect(ctx.setSelectedSpellPairIndex).not.toHaveBeenCalled();
    expect(ctx.setSelectedRunePageIndex).not.toHaveBeenCalled();
    expect(ctx.setSelectedBuildIndex).not.toHaveBeenCalled();

    // 3. recommended-build for DIFFERENT champion (after champ-select-ended while in-game or null activeChampIdRef)
    ctx.activeChampIdRef.current = null;
    vi.mocked(ctx.setBuild).mockClear();
    recommendedBuildHandler?.(ahriBuild);

    expect(ctx.setBuild).toHaveBeenCalledTimes(1);
    expect(typeof vi.mocked(ctx.setBuild).mock.calls[0][0]).not.toBe("function");
    expect(vi.mocked(ctx.setBuild).mock.calls[0][0]).toEqual(ahriBuild);
    expect(ctx.setSelectedSpellPairIndex).toHaveBeenCalledTimes(1);
    expect(ctx.setSelectedRunePageIndex).toHaveBeenCalledTimes(1);
    expect(ctx.setSelectedBuildIndex).toHaveBeenCalledTimes(1);

    // 4. champ-select-ended clears champSelectRef synchronously outside in-game phase
    champSelectEndedHandler?.();
    expect(ctx.champSelectRef.current).toBeNull();
    expect(lcuIpc.onChampSelected).toHaveBeenCalledTimes(1);
    sub.unlisten();
  });

  it("passes plain payload to setChampSelect and resets spells/selections once outside updater during snapshot hydration", async () => {
    const ctx = createContext();
    ctx.activeChampIdRef.current = 18;
    ctx.champSelectRef.current = tristanaPayload;
    ctx.buildRef.current = baseBuild;

    const resetBuildSelections = vi.fn();
    const notifyChampionPulledOnce = vi.fn();
    const fetchBuildForPayload = vi.fn().mockResolvedValue(undefined);

    const snapshot: ActiveChampSelectSnapshot = {
      gameflow_phase: "ChampSelect",
      champ_selected: ahriPayload,
      build: ahriBuild,
    };

    await hydrateActiveChampSelectSnapshot(snapshot, {
      ctx,
      before: { sessionSeq: 0, phaseSeq: 0 },
      getCurrentEventSeq: () => ({ sessionSeq: 1, phaseSeq: 1 }),
      isActive: () => true,
      resetBuildSelections,
      notifyChampionPulledOnce,
      fetchBuildForPayload,
    });

    expect(ctx.champSelectRef.current).toEqual(ahriPayload);
    expect(ctx.setChampSelect).toHaveBeenCalledTimes(1);
    expect(typeof vi.mocked(ctx.setChampSelect).mock.calls[0][0]).not.toBe("function");
    expect(vi.mocked(ctx.setChampSelect).mock.calls[0][0]).toEqual(ahriPayload);
    expect(ctx.setSpellsInverted).toHaveBeenCalledTimes(1);
    expect(ctx.setSpellsInverted).toHaveBeenCalledWith(false);
    expect(resetBuildSelections).toHaveBeenCalledTimes(1);
    expect(ctx.setBuild).toHaveBeenCalledWith(ahriBuild);
    expect(notifyChampionPulledOnce).toHaveBeenCalledTimes(1);
    expect(fetchBuildForPayload).not.toHaveBeenCalled();
  });

  it("preserves spells/selections when hydrating snapshot for the same champion already in refs", async () => {
    const ctx = createContext();
    ctx.activeChampIdRef.current = 18;
    ctx.champSelectRef.current = tristanaPayload;
    ctx.buildRef.current = baseBuild;

    const resetBuildSelections = vi.fn();
    const notifyChampionPulledOnce = vi.fn();
    const fetchBuildForPayload = vi.fn().mockResolvedValue(undefined);

    const snapshot: ActiveChampSelectSnapshot = {
      gameflow_phase: "ChampSelect",
      champ_selected: tristanaPayload,
      build: baseBuild,
    };

    await hydrateActiveChampSelectSnapshot(snapshot, {
      ctx,
      before: { sessionSeq: 0, phaseSeq: 0 },
      getCurrentEventSeq: () => ({ sessionSeq: 0, phaseSeq: 0 }),
      isActive: () => true,
      resetBuildSelections,
      notifyChampionPulledOnce,
      fetchBuildForPayload,
    });

    expect(ctx.setChampSelect).toHaveBeenCalledWith(tristanaPayload);
    expect(ctx.setSpellsInverted).not.toHaveBeenCalled();
    expect(resetBuildSelections).not.toHaveBeenCalled();
    expect(ctx.setBuild).toHaveBeenCalledWith(baseBuild);
    expect(notifyChampionPulledOnce).toHaveBeenCalledTimes(1);
  });
});
