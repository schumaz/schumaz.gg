import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CacheClearScope, LocalCacheInfo } from "../../../types";
import { assetsIpc, settingsIpc } from "../../../services/ipc";
import { LOCAL_CACHE_INFO_TTL_MS, useLocalCache } from "../useLocalCache";

vi.mock("../../../services/ipc", () => ({
  assetsIpc: {
    isTauriRuntime: vi.fn(),
  },
  settingsIpc: {
    getLocalCacheInfo: vi.fn(),
    clearLocalCache: vi.fn(),
    onCacheCleared: vi.fn().mockResolvedValue(() => {}),
  },
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeCacheInfo(totalBytes: number): LocalCacheInfo {
  return {
    totalBytes,
    assetsBytes: totalBytes,
    dataBytes: 0,
    fileCount: totalBytes > 0 ? 1 : 0,
  };
}

describe("useLocalCache sequence guards (MED-05.3)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(assetsIpc.isTauriRuntime).mockReturnValue(true);
  });

  it("ignores stale refresh responses and errors when a newer refresh is in flight", async () => {
    const first = deferred<LocalCacheInfo>();
    const second = deferred<LocalCacheInfo>();
    vi.mocked(settingsIpc.getLocalCacheInfo)
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);

    const { result } = renderHook(() => useLocalCache(true));
    expect(result.current.loading).toBe(true);

    act(() => {
      void result.current.refresh();
    });

    await act(async () => {
      first.reject(new Error("stale failure"));
      await first.promise.catch(() => {});
    });

    expect(result.current.loading).toBe(true);
    expect(result.current.status).toBe("idle");

    await act(async () => {
      second.resolve(makeCacheInfo(4096));
      await second.promise;
    });

    expect(result.current.loading).toBe(false);
    expect(result.current.status).toBe("idle");
    expect(result.current.cacheInfo?.totalBytes).toBe(4096);
  });

  it("prevents stale refresh from overwriting clearCache result while still clearing loading", async () => {
    const refreshDeferred = deferred<LocalCacheInfo>();
    const clearDeferred = deferred<LocalCacheInfo>();
    vi.mocked(settingsIpc.getLocalCacheInfo).mockReturnValueOnce(refreshDeferred.promise);
    vi.mocked(settingsIpc.clearLocalCache).mockReturnValueOnce(clearDeferred.promise);
    const onCacheCleared = vi.fn();

    const { result } = renderHook(() => useLocalCache(true, onCacheCleared));
    expect(result.current.loading).toBe(true);

    act(() => {
      void result.current.clearCache("builds");
      void result.current.clearCache("all");
    });
    expect(settingsIpc.clearLocalCache).toHaveBeenCalledTimes(1);
    expect(result.current.clearing).toBe(true);

    await act(async () => {
      clearDeferred.resolve(makeCacheInfo(128));
      await clearDeferred.promise;
    });

    expect(onCacheCleared).toHaveBeenCalledWith("builds");
    expect(result.current.clearing).toBe(false);
    expect(result.current.status).toBe("cleared");
    expect(result.current.cacheInfo?.totalBytes).toBe(128);

    await act(async () => {
      refreshDeferred.resolve(makeCacheInfo(9999));
      await refreshDeferred.promise;
    });

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });
    expect(result.current.status).toBe("cleared");
    expect(result.current.cacheInfo?.totalBytes).toBe(128);
  });

  it("reuses cache info within the 10s TTL and invalidates on expiry, clearCache, and cache-cleared event", async () => {
    let cacheClearedHandler: ((scope: CacheClearScope) => void) | null = null;
    vi.mocked(settingsIpc.onCacheCleared).mockImplementation(async (handler) => {
      cacheClearedHandler = handler;
      return () => {
        if (cacheClearedHandler === handler) cacheClearedHandler = null;
      };
    });
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
    vi.mocked(settingsIpc.getLocalCacheInfo).mockResolvedValue(makeCacheInfo(512));
    vi.mocked(settingsIpc.clearLocalCache).mockResolvedValue(makeCacheInfo(0));

    const { result, rerender } = renderHook(({ enabled }) => useLocalCache(enabled), {
      initialProps: { enabled: true },
    });

    await waitFor(() => expect(result.current.cacheInfo?.totalBytes).toBe(512));
    expect(settingsIpc.getLocalCacheInfo).toHaveBeenCalledTimes(1);

    // Re-enable within 10s TTL -> no extra IPC call
    rerender({ enabled: false });
    nowSpy.mockReturnValue(1_000_000 + LOCAL_CACHE_INFO_TTL_MS - 1);
    rerender({ enabled: true });
    expect(settingsIpc.getLocalCacheInfo).toHaveBeenCalledTimes(1);

    // Re-enable after TTL expires -> fetches again
    rerender({ enabled: false });
    nowSpy.mockReturnValue(1_000_000 + LOCAL_CACHE_INFO_TTL_MS);
    rerender({ enabled: true });
    await waitFor(() => expect(settingsIpc.getLocalCacheInfo).toHaveBeenCalledTimes(2));

    // cache-cleared event invalidates TTL immediately
    act(() => {
      cacheClearedHandler?.("all");
    });
    rerender({ enabled: false });
    rerender({ enabled: true });
    await waitFor(() => expect(settingsIpc.getLocalCacheInfo).toHaveBeenCalledTimes(3));

    // clearCache also invalidates TTL immediately
    await act(async () => {
      await result.current.clearCache("builds");
    });
    rerender({ enabled: false });
    rerender({ enabled: true });
    await waitFor(() => expect(settingsIpc.getLocalCacheInfo).toHaveBeenCalledTimes(4));

    nowSpy.mockRestore();
  });
});
