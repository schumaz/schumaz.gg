import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildIpc, injectorIpc, lcuIpc, type UnlistenFn } from "../../../services/ipc";
import { subscribeToLcuEvents, type LcuListenersContext } from "../lcuEventListeners";

vi.mock("../../../services/ipc", () => ({
  lcuIpc: {
    onLcuConnected: vi.fn(),
    onLcuDisconnected: vi.fn(),
    onChampSelected: vi.fn(),
    onChampSelectEnded: vi.fn(),
    onChampSelectReconciled: vi.fn(),
    onGameflowPhaseChanged: vi.fn(),
    onMatchEnded: vi.fn(),
  },
  buildIpc: {
    onRecommendedBuild: vi.fn(),
    getRecommendedBuildForChampion: vi.fn(),
    updateBuildFilters: vi.fn(),
  },
  injectorIpc: {
    onBuildInjected: vi.fn(),
  },
}));

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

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

describe("subscribeToLcuEvents cleanup & allSettled resilience (MED-05.4)", () => {
  const flushMicrotasks = () => new Promise((resolve) => setTimeout(resolve, 0));

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("cleans up all already-resolved and late-resolving listeners when any subscription rejects", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const unlistenConnected = vi.fn();
    const unlistenDisconnected = vi.fn();
    const unlistenChampSelected = vi.fn();
    const unlistenRecommended = vi.fn();
    const unlistenReconciled = vi.fn();
    const unlistenPhase = vi.fn();
    const unlistenMatchEnded = vi.fn();
    const unlistenInjected = vi.fn();
    const lateMatchEnded = createDeferred<UnlistenFn>();

    vi.mocked(lcuIpc.onLcuConnected).mockResolvedValueOnce(unlistenConnected);
    vi.mocked(lcuIpc.onLcuDisconnected).mockResolvedValueOnce(unlistenDisconnected);
    vi.mocked(lcuIpc.onChampSelected).mockResolvedValueOnce(unlistenChampSelected);
    vi.mocked(lcuIpc.onChampSelectEnded).mockRejectedValueOnce(new Error("event setup failed"));
    vi.mocked(buildIpc.onRecommendedBuild).mockResolvedValueOnce(unlistenRecommended);
    vi.mocked(lcuIpc.onChampSelectReconciled).mockResolvedValueOnce(unlistenReconciled);
    vi.mocked(lcuIpc.onGameflowPhaseChanged).mockResolvedValueOnce(unlistenPhase);
    vi.mocked(lcuIpc.onMatchEnded).mockReturnValueOnce(lateMatchEnded.promise);
    vi.mocked(injectorIpc.onBuildInjected).mockResolvedValueOnce(unlistenInjected);

    const sub = subscribeToLcuEvents(createContext());
    await flushMicrotasks();

    // Listeners resolved before/around rejection are already cleaned up without waiting on lateMatchEnded
    expect(unlistenConnected).toHaveBeenCalledTimes(1);
    expect(unlistenDisconnected).toHaveBeenCalledTimes(1);
    expect(unlistenChampSelected).toHaveBeenCalledTimes(1);
    expect(unlistenRecommended).toHaveBeenCalledTimes(1);
    expect(unlistenReconciled).toHaveBeenCalledTimes(1);
    expect(unlistenPhase).toHaveBeenCalledTimes(1);
    expect(unlistenMatchEnded).not.toHaveBeenCalled();

    lateMatchEnded.resolve(unlistenMatchEnded);
    await sub.ready;

    expect(unlistenMatchEnded).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledTimes(1);

    // Subsequent unmount must not double-unlisten
    sub.unlisten();
    expect(unlistenConnected).toHaveBeenCalledTimes(1);
    expect(unlistenMatchEnded).toHaveBeenCalledTimes(1);
  });

  it("cleans up resolved and in-flight pending listeners when unlisten() is called before setup settles", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const unlistenConnected = vi.fn();
    const unlistenDisconnected = vi.fn();
    const unlistenChampSelected = vi.fn();
    const unlistenEnded = vi.fn();
    const unlistenRecommended = vi.fn();
    const unlistenReconciled = vi.fn();
    const unlistenPhase = vi.fn();
    const unlistenInjected = vi.fn();

    const pendingPhase = createDeferred<UnlistenFn>();
    const pendingMatchEnded = createDeferred<UnlistenFn>();

    vi.mocked(lcuIpc.onLcuConnected).mockResolvedValueOnce(unlistenConnected);
    vi.mocked(lcuIpc.onLcuDisconnected).mockResolvedValueOnce(unlistenDisconnected);
    vi.mocked(lcuIpc.onChampSelected).mockResolvedValueOnce(unlistenChampSelected);
    vi.mocked(lcuIpc.onChampSelectEnded).mockResolvedValueOnce(unlistenEnded);
    vi.mocked(buildIpc.onRecommendedBuild).mockResolvedValueOnce(unlistenRecommended);
    vi.mocked(lcuIpc.onChampSelectReconciled).mockResolvedValueOnce(unlistenReconciled);
    vi.mocked(lcuIpc.onGameflowPhaseChanged).mockReturnValueOnce(pendingPhase.promise);
    vi.mocked(lcuIpc.onMatchEnded).mockReturnValueOnce(pendingMatchEnded.promise);
    vi.mocked(injectorIpc.onBuildInjected).mockResolvedValueOnce(unlistenInjected);

    const sub = subscribeToLcuEvents(createContext());
    await flushMicrotasks();

    // Unmount while two registrations are still in flight
    sub.unlisten();

    expect(unlistenConnected).toHaveBeenCalledTimes(1);
    expect(unlistenDisconnected).toHaveBeenCalledTimes(1);
    expect(unlistenChampSelected).toHaveBeenCalledTimes(1);
    expect(unlistenEnded).toHaveBeenCalledTimes(1);
    expect(unlistenRecommended).toHaveBeenCalledTimes(1);
    expect(unlistenReconciled).toHaveBeenCalledTimes(1);
    expect(unlistenPhase).not.toHaveBeenCalled();

    // Late resolution cleans up immediately; late rejection does not double-cleanup
    pendingPhase.resolve(unlistenPhase);
    pendingMatchEnded.reject(new Error("late failure"));
    await sub.ready;

    expect(unlistenPhase).toHaveBeenCalledTimes(1);
    expect(unlistenConnected).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledTimes(1);
  });

  it("handles a synchronous throw during registration and cleans up earlier listeners", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const unlistenConnected = vi.fn();
    const unlistenDisconnected = vi.fn();

    vi.mocked(lcuIpc.onLcuConnected).mockResolvedValueOnce(unlistenConnected);
    vi.mocked(lcuIpc.onLcuDisconnected).mockResolvedValueOnce(unlistenDisconnected);
    vi.mocked(lcuIpc.onChampSelected).mockImplementationOnce(() => {
      throw new Error("sync failure");
    });

    const sub = subscribeToLcuEvents(createContext());
    await sub.ready;

    expect(unlistenConnected).toHaveBeenCalledTimes(1);
    expect(unlistenDisconnected).toHaveBeenCalledTimes(1);
    expect(lcuIpc.onChampSelectEnded).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledTimes(1);
  });

  it("keeps unlisten() idempotent and continues teardown if an unlistener throws", async () => {
    const unlistenConnected = vi.fn().mockImplementation(() => {
      throw new Error("teardown boom");
    });
    const unlistenOthers = Array.from({ length: 8 }, () => vi.fn());

    vi.mocked(lcuIpc.onLcuConnected).mockResolvedValueOnce(unlistenConnected);
    vi.mocked(lcuIpc.onLcuDisconnected).mockResolvedValueOnce(unlistenOthers[0]);
    vi.mocked(lcuIpc.onChampSelected).mockResolvedValueOnce(unlistenOthers[1]);
    vi.mocked(lcuIpc.onChampSelectEnded).mockResolvedValueOnce(unlistenOthers[2]);
    vi.mocked(buildIpc.onRecommendedBuild).mockResolvedValueOnce(unlistenOthers[3]);
    vi.mocked(lcuIpc.onChampSelectReconciled).mockResolvedValueOnce(unlistenOthers[4]);
    vi.mocked(lcuIpc.onGameflowPhaseChanged).mockResolvedValueOnce(unlistenOthers[5]);
    vi.mocked(lcuIpc.onMatchEnded).mockResolvedValueOnce(unlistenOthers[6]);
    vi.mocked(injectorIpc.onBuildInjected).mockResolvedValueOnce(unlistenOthers[7]);

    const sub = subscribeToLcuEvents(createContext());
    await sub.ready;

    expect(() => sub.unlisten()).not.toThrow();
    expect(() => sub.unlisten()).not.toThrow();

    expect(unlistenConnected).toHaveBeenCalledTimes(1);
    for (const fn of unlistenOthers) {
      expect(fn).toHaveBeenCalledTimes(1);
    }
  });
});
