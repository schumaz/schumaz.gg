import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { useWindowControls } from "../hooks/useWindowControls";
import { windowIpc } from "../services/ipc/window.ipc";

describe("useWindowControls", () => {
  const winRecord = window as unknown as Record<string, unknown>;
  let hadTauriInternals = false;
  let prevTauriInternals: unknown;

  beforeEach(() => {
    vi.restoreAllMocks();
    hadTauriInternals = "__TAURI_INTERNALS__" in winRecord;
    prevTauriInternals = winRecord.__TAURI_INTERNALS__;
    delete winRecord.__TAURI_INTERNALS__;
  });

  afterEach(() => {
    if (hadTauriInternals) {
      winRecord.__TAURI_INTERNALS__ = prevTauriInternals;
    } else {
      delete winRecord.__TAURI_INTERNALS__;
    }
    vi.useRealTimers();
  });

  it("exposes stable window control callbacks and updates isMaximized on toggle", async () => {
    const minSpy = vi.spyOn(windowIpc, "minimizeWindow").mockResolvedValue(undefined);
    const maxSpy = vi.spyOn(windowIpc, "toggleMaximizeWindow").mockResolvedValue(undefined);
    const closeSpy = vi.spyOn(windowIpc, "closeWindow").mockResolvedValue(undefined);
    const isMaxSpy = vi.spyOn(windowIpc, "isWindowMaximized").mockResolvedValue(true);

    const { result } = renderHook(() => useWindowControls());
    const initialMinimize = result.current.minimizeWindow;
    const initialToggle = result.current.toggleMaximizeWindow;
    const initialClose = result.current.closeWindow;

    expect(result.current.isMaximized).toBe(false);

    act(() => {
      result.current.minimizeWindow();
      result.current.closeWindow();
      result.current.toggleMaximizeWindow();
    });

    expect(minSpy).toHaveBeenCalledTimes(1);
    expect(closeSpy).toHaveBeenCalledTimes(1);
    expect(maxSpy).toHaveBeenCalledTimes(1);

    await waitFor(() => {
      expect(isMaxSpy).toHaveBeenCalled();
      expect(result.current.isMaximized).toBe(true);
    });

    expect(result.current.minimizeWindow).toBe(initialMinimize);
    expect(result.current.toggleMaximizeWindow).toBe(initialToggle);
    expect(result.current.closeWindow).toBe(initialClose);
  });

  it("debounces window resize maximize-state IPC checks to a single settled call after 120ms", async () => {
    winRecord.__TAURI_INTERNALS__ = {};
    vi.useFakeTimers();

    const isMaxSpy = vi
      .spyOn(windowIpc, "isWindowMaximized")
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);

    const { result, unmount } = renderHook(() => useWindowControls());

    await act(async () => {
      await Promise.resolve();
    });

    expect(isMaxSpy).toHaveBeenCalledTimes(1);
    expect(result.current.isMaximized).toBe(false);

    act(() => {
      for (let i = 0; i < 20; i += 1) {
        window.dispatchEvent(new Event("resize"));
      }
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(119);
    });
    expect(isMaxSpy).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(isMaxSpy).toHaveBeenCalledTimes(2);
    expect(result.current.isMaximized).toBe(true);

    unmount();
    act(() => {
      window.dispatchEvent(new Event("resize"));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(120);
    });
    expect(isMaxSpy).toHaveBeenCalledTimes(2);
  });
});
