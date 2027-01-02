import { afterEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { profileIpc, settingsIpc } from "../../../services/ipc";
import type { CacheClearScope, MatchScoreboardDetail } from "../../../types";
import { MAX_SCOREBOARD_CACHE_ENTRIES, useMatchScoreboard } from "../useMatchScoreboard";
import { make5v5ScoreboardDetail } from "./scoreboardFixtures";

describe("MAX-09.2 — useMatchScoreboard LRU cap & deterministic invalidation", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("caps RAM cache at 16 entries with LRU promotion on hit and prunes evicted entries from state", async () => {
    const fetchSpy = vi
      .spyOn(profileIpc, "getMatchScoreboardDetail")
      .mockImplementation(async (gameId) => make5v5ScoreboardDetail(gameId));

    const resetKey = { summonerId: 1 };
    const { result } = renderHook(() => useMatchScoreboard(true, resetKey, "pt_BR"));

    // Fill cache to exact cap: 1..16
    for (let id = 1; id <= MAX_SCOREBOARD_CACHE_ENTRIES; id += 1) {
      await act(async () => {
        await result.current.loadScoreboard(id);
      });
    }
    expect(fetchSpy).toHaveBeenCalledTimes(MAX_SCOREBOARD_CACHE_ENTRIES);

    // Touch game 1 (cache hit -> promotes 1 to MRU; game 2 becomes LRU)
    await act(async () => {
      await result.current.loadScoreboard(1);
    });
    expect(fetchSpy).toHaveBeenCalledTimes(MAX_SCOREBOARD_CACHE_ENTRIES);

    // Load game 17 -> evicts game 2, keeps game 1 and game 17
    await act(async () => {
      await result.current.loadScoreboard(MAX_SCOREBOARD_CACHE_ENTRIES + 1);
    });
    expect(fetchSpy).toHaveBeenCalledTimes(MAX_SCOREBOARD_CACHE_ENTRIES + 1);
    expect(result.current.getEntry(1).status).toBe("ready");
    expect(result.current.getEntry(2).status).toBe("idle");
    expect(result.current.getEntry(MAX_SCOREBOARD_CACHE_ENTRIES + 1).status).toBe("ready");

    // Re-opening evicted game 2 triggers a fresh IPC fetch
    await act(async () => {
      await result.current.loadScoreboard(2);
    });
    expect(fetchSpy).toHaveBeenCalledTimes(MAX_SCOREBOARD_CACHE_ENTRIES + 2);
    expect(result.current.getEntry(2).status).toBe("ready");
    // Loading 2 evicts 3 (since 1 was promoted before 17)
    expect(result.current.getEntry(3).status).toBe("idle");
  });

  it("clears cache deterministically on account switch, drops stale in-flight fetches, and respects cache-clear scopes", async () => {
    let cacheClearHandler: ((scope: CacheClearScope) => void) | null = null;
    vi.spyOn(settingsIpc, "onCacheCleared").mockImplementation(async (handler) => {
      cacheClearHandler = handler;
      return () => {
        if (cacheClearHandler === handler) cacheClearHandler = null;
      };
    });

    let resolveStale!: (value: MatchScoreboardDetail) => void;
    const stalePromise = new Promise<MatchScoreboardDetail>((resolve) => {
      resolveStale = resolve;
    });

    const fetchSpy = vi
      .spyOn(profileIpc, "getMatchScoreboardDetail")
      .mockImplementationOnce(async () => make5v5ScoreboardDetail(100))
      .mockImplementationOnce(() => stalePromise)
      .mockImplementation(async (gameId) => make5v5ScoreboardDetail(gameId));

    const { result, rerender } = renderHook(
      ({ summonerId }) => useMatchScoreboard(true, summonerId, "pt_BR"),
      { initialProps: { summonerId: 111 } }
    );

    await act(async () => {
      await result.current.loadScoreboard(100);
    });
    expect(result.current.getEntry(100).status).toBe("ready");

    // Start in-flight fetch for game 200, then switch summoner before it resolves
    let pendingLoad!: Promise<void>;
    act(() => {
      pendingLoad = result.current.loadScoreboard(200);
    });
    expect(result.current.getEntry(200).status).toBe("loading");

    rerender({ summonerId: 222 });
    expect(result.current.getEntry(100).status).toBe("idle");
    expect(result.current.getEntry(200).status).toBe("idle");

    // Resolving stale response from previous account must not repopulate cache
    await act(async () => {
      resolveStale(make5v5ScoreboardDetail(200));
      await pendingLoad;
    });
    expect(result.current.getEntry(200).status).toBe("idle");

    // Load game 300 for new account; clearing "images" keeps it, clearing "builds" or "all" flushes it
    await act(async () => {
      await result.current.loadScoreboard(300);
    });
    expect(result.current.getEntry(300).status).toBe("ready");
    const seqBefore = result.current.clearSeq;

    act(() => {
      cacheClearHandler?.("images");
    });
    expect(result.current.getEntry(300).status).toBe("ready");
    expect(result.current.clearSeq).toBe(seqBefore);

    act(() => {
      cacheClearHandler?.("builds");
    });
    expect(result.current.getEntry(300).status).toBe("idle");
    expect(result.current.clearSeq).toBe(seqBefore + 1);

    await act(async () => {
      await result.current.loadScoreboard(300);
    });
    expect(result.current.getEntry(300).status).toBe("ready");

    act(() => {
      cacheClearHandler?.("all");
    });
    expect(result.current.getEntry(300).status).toBe("idle");
    expect(result.current.clearSeq).toBe(seqBefore + 2);
    expect(fetchSpy).toHaveBeenCalledTimes(4);
  });

  it("returns referentially stable entry objects across idle, offline, loading, error, and ready states", async () => {
    let resolveLoad!: (value: MatchScoreboardDetail) => void;
    const pending = new Promise<MatchScoreboardDetail>((resolve) => {
      resolveLoad = resolve;
    });

    vi.spyOn(profileIpc, "getMatchScoreboardDetail")
      .mockImplementationOnce(() => pending)
      .mockRejectedValueOnce(new Error("boom"));

    const { result, rerender } = renderHook(
      ({ connected }) => useMatchScoreboard(connected, 1, "pt_BR"),
      { initialProps: { connected: false } }
    );

    const offlineA = result.current.getEntry(999);
    const offlineB = result.current.getEntry(888);
    expect(offlineA.status).toBe("offline");
    expect(offlineA).toBe(offlineB);

    rerender({ connected: true });
    const idleA = result.current.getEntry(999);
    const idleB = result.current.getEntry(888);
    expect(idleA.status).toBe("idle");
    expect(idleA).toBe(idleB);

    let loadPromise!: Promise<void>;
    act(() => {
      loadPromise = result.current.loadScoreboard(10);
    });
    const loadingA = result.current.getEntry(10);
    const loadingB = result.current.getEntry(10);
    expect(loadingA.status).toBe("loading");
    expect(loadingA).toBe(loadingB);

    await act(async () => {
      resolveLoad(make5v5ScoreboardDetail(10));
      await loadPromise;
    });
    const readyA = result.current.getEntry(10);
    const readyB = result.current.getEntry(10);
    expect(readyA.status).toBe("ready");
    expect(readyA).toBe(readyB);

    await act(async () => {
      await result.current.loadScoreboard(20);
    });
    const errorA = result.current.getEntry(20);
    const errorB = result.current.getEntry(20);
    expect(errorA.status).toBe("error");
    expect(errorA).toBe(errorB);
  });
});
