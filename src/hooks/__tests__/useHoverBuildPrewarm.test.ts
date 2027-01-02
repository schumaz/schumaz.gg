import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { buildIpc } from "../../services/ipc";
import {
  HOVER_PREWARM_DWELL_MS,
  HOVER_PREWARM_SCROLL_COOLDOWN_MS,
  buildHoverPrewarmKey,
  clearHoverBuildPrewarmCache,
  useHoverBuildPrewarm,
} from "../useHoverBuildPrewarm";

describe("useHoverBuildPrewarm", () => {
  let prewarmSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.useFakeTimers();
    clearHoverBuildPrewarmCache();
    prewarmSpy = vi
      .spyOn(buildIpc, "prewarmCachedBuildFromDisk")
      .mockResolvedValue(undefined);
  });

  afterEach(() => {
    prewarmSpy.mockRestore();
    clearHoverBuildPrewarmCache();
    vi.useRealTimers();
  });

  it("fires prewarmCachedBuildFromDisk only after dwell >= 180 ms and normalizes params", () => {
    const { result } = renderHook(() => useHoverBuildPrewarm());

    act(() => {
      result.current.schedulePrewarm({
        championId: 103,
        queueId: 420,
        position: "  mid ",
        tier: "emerald_plus",
        region: "global",
        patch: " 16.22 ",
      });
    });

    act(() => {
      vi.advanceTimersByTime(HOVER_PREWARM_DWELL_MS - 1);
    });
    expect(prewarmSpy).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(prewarmSpy).toHaveBeenCalledTimes(1);
    expect(prewarmSpy).toHaveBeenCalledWith(103, 420, "mid", "emerald_plus", "global", "16.22");
  });

  it("clamps configured dwellMs to at least HOVER_PREWARM_DWELL_MS", () => {
    const { result } = renderHook(() => useHoverBuildPrewarm({ dwellMs: 50 }));

    act(() => {
      result.current.schedulePrewarm({ championId: 103, queueId: 450 });
      vi.advanceTimersByTime(HOVER_PREWARM_DWELL_MS - 1);
    });
    expect(prewarmSpy).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(prewarmSpy).toHaveBeenCalledTimes(1);
    expect(prewarmSpy).toHaveBeenCalledWith(103, 450, null, null, null, null);
  });

  it("cancels pending prewarm immediately on cancelPrewarm (mouse leave) and replaces previous target", () => {
    const { result } = renderHook(() => useHoverBuildPrewarm());

    act(() => {
      result.current.schedulePrewarm({ championId: 103, queueId: 420, position: "mid" });
      vi.advanceTimersByTime(100);
      result.current.cancelPrewarm();
      vi.advanceTimersByTime(500);
    });
    expect(prewarmSpy).not.toHaveBeenCalled();

    act(() => {
      result.current.schedulePrewarm({ championId: 103, queueId: 420, position: "mid" });
      vi.advanceTimersByTime(100);
      result.current.schedulePrewarm({ championId: 238, queueId: 420, position: "mid" });
      vi.advanceTimersByTime(100);
    });
    expect(prewarmSpy).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(80);
    });
    expect(prewarmSpy).toHaveBeenCalledTimes(1);
    expect(prewarmSpy).toHaveBeenCalledWith(238, 420, "mid", null, null, null);
  });

  it("cancels pending prewarm on scroll, suppresses scheduling during scroll, and recovers after cooldown", () => {
    const { result } = renderHook(() => useHoverBuildPrewarm());

    act(() => {
      result.current.schedulePrewarm({ championId: 103, queueId: 420, position: "mid" });
      vi.advanceTimersByTime(100);
      result.current.handleScroll();
      vi.advanceTimersByTime(50);
      result.current.schedulePrewarm({ championId: 238, queueId: 420, position: "mid" });
      vi.advanceTimersByTime(HOVER_PREWARM_DWELL_MS);
    });
    expect(prewarmSpy).not.toHaveBeenCalled();

    // After scroll quiet cooldown expires, a new hover schedules and fires normally.
    act(() => {
      vi.advanceTimersByTime(HOVER_PREWARM_SCROLL_COOLDOWN_MS);
      result.current.schedulePrewarm({ championId: 238, queueId: 420, position: "mid" });
      vi.advanceTimersByTime(HOVER_PREWARM_DWELL_MS);
    });
    expect(prewarmSpy).toHaveBeenCalledTimes(1);
    expect(prewarmSpy).toHaveBeenCalledWith(238, 420, "mid", null, null, null);
  });

  it("deduplicates identical targets within the session even across hook remounts", () => {
    const first = renderHook(() => useHoverBuildPrewarm());
    act(() => {
      first.result.current.schedulePrewarm({
        championId: 103,
        queueId: 420,
        position: "MID",
        tier: "Emerald_Plus",
        region: "GLOBAL",
        patch: "16.22",
      });
      vi.advanceTimersByTime(HOVER_PREWARM_DWELL_MS);
    });
    expect(prewarmSpy).toHaveBeenCalledTimes(1);
    first.unmount();

    const second = renderHook(() => useHoverBuildPrewarm());
    act(() => {
      second.result.current.schedulePrewarm({
        championId: 103,
        queueId: 420,
        position: "mid",
        tier: "emerald_plus",
        region: "global",
        patch: " 16.22 ",
      });
      vi.advanceTimersByTime(HOVER_PREWARM_DWELL_MS * 2);
    });
    expect(prewarmSpy).toHaveBeenCalledTimes(1);

    // Distinct filter dimension produces a distinct key and fires again.
    act(() => {
      second.result.current.schedulePrewarm({
        championId: 103,
        queueId: 420,
        position: "top",
        tier: "emerald_plus",
        region: "global",
        patch: "16.22",
      });
      vi.advanceTimersByTime(HOVER_PREWARM_DWELL_MS);
    });
    expect(prewarmSpy).toHaveBeenCalledTimes(2);
    expect(
      buildHoverPrewarmKey({
        championId: 103,
        queueId: 420,
        position: "MID",
        tier: "EMERALD_PLUS",
        region: "GLOBAL",
        patch: " 16.22 ",
      })
    ).toBe("103:420:mid:emerald_plus:global:16.22");
  });

  it("ignores invalid champion IDs, swallows rejected IPC promises, clears timers on unmount, and keeps stable callbacks", async () => {
    prewarmSpy.mockRejectedValueOnce(new Error("ipc offline"));

    const { result, rerender, unmount } = renderHook(
      ({ dwellMs }: { dwellMs: number }) => useHoverBuildPrewarm({ dwellMs }),
      { initialProps: { dwellMs: 180 } }
    );
    const initialSchedule = result.current.schedulePrewarm;
    const initialCancel = result.current.cancelPrewarm;
    const initialScroll = result.current.handleScroll;

    rerender({ dwellMs: 240 });
    expect(result.current.schedulePrewarm).toBe(initialSchedule);
    expect(result.current.cancelPrewarm).toBe(initialCancel);
    expect(result.current.handleScroll).toBe(initialScroll);

    act(() => {
      result.current.schedulePrewarm({ championId: 0, queueId: 420 });
      result.current.schedulePrewarm({ championId: -1, queueId: 420 });
      result.current.schedulePrewarm({ championId: Number.NaN, queueId: 420 });
      vi.advanceTimersByTime(500);
    });
    expect(prewarmSpy).not.toHaveBeenCalled();

    // Rejected IPC call is fire-and-forget without unhandled rejection.
    act(() => {
      result.current.schedulePrewarm({ championId: 103, queueId: 1700 });
      vi.advanceTimersByTime(240);
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(prewarmSpy).toHaveBeenCalledTimes(1);

    // Pending timer on unmount must not fire afterward.
    act(() => {
      result.current.schedulePrewarm({ championId: 157, queueId: 1700 });
    });
    unmount();
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(prewarmSpy).toHaveBeenCalledTimes(1);
  });
});
