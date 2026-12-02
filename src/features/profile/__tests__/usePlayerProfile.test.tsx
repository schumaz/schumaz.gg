import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { profileIpc, type UnlistenFn } from "../../../services/ipc";
import type { CachedProfileResult, PlayerProfile, SummonerInfo } from "../../../types";
import { usePlayerProfile } from "../usePlayerProfile";

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function makeSummoner(summonerId = 777, gameName = "Schuma"): SummonerInfo {
  return {
    summonerId,
    gameName,
    tagLine: "BR1",
    displayName: gameName,
    summonerLevel: 300,
    profileIconId: 548,
  };
}

function makeProfile(summonerId = 777, gameName = "Schuma"): PlayerProfile {
  return {
    summoner: makeSummoner(summonerId, gameName),
    profile_icon_url: "https://ddragon.leagueoflegends.com/cdn/16.22.1/img/profileicon/548.png",
    background_skin_id: 103015,
    background_skin_name: "Ahri",
    background_splash_url: "https://ddragon.leagueoflegends.com/cdn/img/champion/splash/Ahri_15.jpg",
    background_splash_fallback_url:
      "https://ddragon.leagueoflegends.com/cdn/img/champion/splash/Ahri_0.jpg",
    ranked_stats: [],
    top_masteries: [],
    recent_matches: [],
  };
}

function makeFreshCache(summonerId: number, gameName: string): CachedProfileResult {
  return {
    profile: makeProfile(summonerId, gameName),
    createdAtUnix: 1700000000,
    isStale: false,
  };
}

describe("usePlayerProfile refresh listener cleanup", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("unsubscribes immediately and ignores stale callbacks when unmounted before subscribe resolves", async () => {
    const summoner = makeSummoner(777, "Schuma");
    vi.spyOn(profileIpc, "getCachedPlayerProfile").mockResolvedValue(makeFreshCache(777, "Schuma"));
    const getPlayerProfileSpy = vi
      .spyOn(profileIpc, "getPlayerProfile")
      .mockResolvedValue(makeProfile(777, "Refreshed"));

    const deferred = createDeferred<UnlistenFn>();
    const unlisten = vi.fn<UnlistenFn>();
    let capturedHandler: (() => void) | undefined;

    vi.spyOn(profileIpc, "onProfileRefreshRequested").mockImplementation((handler) => {
      capturedHandler = handler;
      return deferred.promise;
    });

    const { result, unmount } = renderHook(() => usePlayerProfile(summoner, "pt_BR"));
    await waitFor(() => {
      expect(result.current.profileInitialReady).toBe(true);
    });

    unmount();

    await act(async () => {
      deferred.resolve(unlisten);
      await deferred.promise;
    });

    expect(unlisten).toHaveBeenCalledTimes(1);

    act(() => {
      capturedHandler?.();
    });
    expect(getPlayerProfileSpy).not.toHaveBeenCalled();
  });

  it("disposes pending subscription on re-subscribe and keeps only the latest listener active", async () => {
    const summonerA = makeSummoner(777, "FirstUser");
    const summonerB = makeSummoner(888, "SecondUser");

    vi.spyOn(profileIpc, "getCachedPlayerProfile").mockImplementation(async (id) =>
      id === 888 ? makeFreshCache(888, "SecondUser") : makeFreshCache(777, "FirstUser")
    );
    const getPlayerProfileSpy = vi
      .spyOn(profileIpc, "getPlayerProfile")
      .mockResolvedValue(makeProfile(888, "RefreshedSecond"));

    const subscriptions: Array<{
      deferred: Deferred<UnlistenFn>;
      handler: () => void;
      unlisten: ReturnType<typeof vi.fn<UnlistenFn>>;
    }> = [];

    vi.spyOn(profileIpc, "onProfileRefreshRequested").mockImplementation((handler) => {
      const deferred = createDeferred<UnlistenFn>();
      const unlisten = vi.fn<UnlistenFn>();
      subscriptions.push({ deferred, handler, unlisten });
      return deferred.promise;
    });

    const { result, rerender, unmount } = renderHook(
      ({ summoner }: { summoner: SummonerInfo }) => usePlayerProfile(summoner, "pt_BR"),
      { initialProps: { summoner: summonerA } }
    );
    await waitFor(() => {
      expect(result.current.profile?.summoner.summonerId).toBe(777);
    });

    // Re-run effect before first subscription resolves (same race as StrictMode remount).
    rerender({ summoner: summonerB });
    await waitFor(() => {
      expect(result.current.profile?.summoner.summonerId).toBe(888);
    });

    expect(subscriptions).toHaveLength(2);
    const [firstSub, secondSub] = subscriptions;

    await act(async () => {
      firstSub.deferred.resolve(firstSub.unlisten);
      await firstSub.deferred.promise;
    });
    expect(firstSub.unlisten).toHaveBeenCalledTimes(1);

    act(() => {
      firstSub.handler();
    });
    expect(getPlayerProfileSpy).not.toHaveBeenCalled();

    await act(async () => {
      secondSub.deferred.resolve(secondSub.unlisten);
      await secondSub.deferred.promise;
    });
    expect(secondSub.unlisten).not.toHaveBeenCalled();

    await act(async () => {
      secondSub.handler();
    });
    await waitFor(() => {
      expect(getPlayerProfileSpy).toHaveBeenCalledWith(true);
    });

    unmount();
    expect(secondSub.unlisten).toHaveBeenCalledTimes(1);
    expect(firstSub.unlisten).toHaveBeenCalledTimes(1);
  });
});
