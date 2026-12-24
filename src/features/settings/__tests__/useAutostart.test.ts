import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useAutostart } from "../useAutostart";
import { assetsIpc, settingsIpc, type AutostartStatus } from "../../../services/ipc";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("useAutostart — sequence & concurrent toggle guards", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(assetsIpc, "isTauriRuntime").mockReturnValue(true);
  });

  it("ignores stale refresh response that resolves after setAutostartEnabled and does not leave loading stuck", async () => {
    const refreshDeferred = deferred<AutostartStatus>();
    const updateDeferred = deferred<AutostartStatus>();

    vi.spyOn(settingsIpc, "getAutostartStatus").mockReturnValueOnce(refreshDeferred.promise);
    vi.spyOn(settingsIpc, "setAutostartEnabled").mockReturnValueOnce(updateDeferred.promise);

    const { result } = renderHook(() => useAutostart(true));
    expect(result.current.loading).toBe(true);

    let updatePromise!: Promise<void>;
    act(() => {
      updatePromise = result.current.setAutostartEnabled(true);
    });

    expect(result.current.loading).toBe(false);
    expect(result.current.updating).toBe(true);

    await act(async () => {
      updateDeferred.resolve({ enabled: true, supported: true, isPortable: false });
      await updatePromise;
    });

    expect(result.current.status).toEqual({ enabled: true, supported: true, isPortable: false });
    expect(result.current.updating).toBe(false);
    expect(result.current.loading).toBe(false);

    // Late stale refresh resolves with old `enabled: false` -> must be discarded
    await act(async () => {
      refreshDeferred.resolve({ enabled: false, supported: true, isPortable: false });
      await refreshDeferred.promise;
    });

    expect(result.current.status).toEqual({ enabled: true, supported: true, isPortable: false });
    expect(result.current.loading).toBe(false);
    expect(result.current.error).toBe(false);
  });

  it("blocks duplicate synchronous setAutostartEnabled calls via updatingRef before re-render", async () => {
    vi.spyOn(settingsIpc, "getAutostartStatus").mockResolvedValue({
      enabled: false,
      supported: true,
      isPortable: false,
    });
    const updateDeferred = deferred<AutostartStatus>();
    const setSpy = vi
      .spyOn(settingsIpc, "setAutostartEnabled")
      .mockReturnValue(updateDeferred.promise);

    const { result } = renderHook(() => useAutostart(false));

    let first!: Promise<void>;
    let second!: Promise<void>;
    act(() => {
      first = result.current.setAutostartEnabled(true);
      second = result.current.setAutostartEnabled(false);
    });

    expect(setSpy).toHaveBeenCalledTimes(1);
    expect(setSpy).toHaveBeenCalledWith(true);

    await act(async () => {
      updateDeferred.resolve({ enabled: true, supported: true, isPortable: false });
      await Promise.all([first, second]);
    });

    expect(result.current.status).toEqual({ enabled: true, supported: true, isPortable: false });
    expect(result.current.updating).toBe(false);
  });

  it("ignores out-of-order refresh responses and keeps loading true until latest refresh settles", async () => {
    const firstRefresh = deferred<AutostartStatus>();
    const secondRefresh = deferred<AutostartStatus>();
    vi.spyOn(settingsIpc, "getAutostartStatus")
      .mockReturnValueOnce(firstRefresh.promise)
      .mockReturnValueOnce(secondRefresh.promise);

    const { result } = renderHook(() => useAutostart(false));

    let p1!: Promise<void>;
    let p2!: Promise<void>;
    act(() => {
      p1 = result.current.refresh();
      p2 = result.current.refresh();
    });

    expect(result.current.loading).toBe(true);

    await act(async () => {
      firstRefresh.resolve({ enabled: false, supported: true, isPortable: false });
      await p1;
    });

    // Stale first refresh must neither overwrite status nor prematurely clear loading
    expect(result.current.status).toBeNull();
    expect(result.current.loading).toBe(true);

    await act(async () => {
      secondRefresh.resolve({ enabled: true, supported: true, isPortable: false });
      await p2;
    });

    expect(result.current.status).toEqual({ enabled: true, supported: true, isPortable: false });
    expect(result.current.loading).toBe(false);
  });
});
