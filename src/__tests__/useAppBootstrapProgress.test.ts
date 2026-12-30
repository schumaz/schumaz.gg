import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { useAppBootstrap } from "../hooks/useAppBootstrap";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  convertFileSrc: vi.fn((path: string, protocol = "asset") => `${protocol}://localhost/${path}`),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn().mockImplementation(() => Promise.resolve(() => {})),
}));

describe("useAppBootstrap — Monotonic Progress Ref & Eager Static Preload", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
  });

  it("advances progress monotonically via ref without triggering a second render per milestone", () => {
    vi.mocked(invoke).mockImplementation(() => new Promise(() => {}));
    let renderCount = 0;
    const { result, rerender } = renderHook(
      ({ prefs }: { prefs: boolean }) => {
        renderCount += 1;
        return useAppBootstrap({
          enabled: true,
          preferencesReady: prefs,
          lcuInitialChecked: false,
          profileInitialReady: false,
          criticalImageUrls: [],
        });
      },
      { initialProps: { prefs: false } }
    );
    const rendersAfterMount = renderCount;
    const initialProgress = result.current.progress;
    rerender({ prefs: true });
    expect(result.current.progress).toBeGreaterThan(initialProgress);
    expect(renderCount).toBe(rendersAfterMount + 1);
    const peakProgress = result.current.progress;
    rerender({ prefs: false });
    expect(result.current.progress).toBe(peakProgress);
    expect(renderCount).toBe(rendersAfterMount + 2);
  });

  it("starts preloading static critical images immediately on mount before profileInitialReady", () => {
    const createdSrcs: string[] = [];
    class MockImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      complete = true;
      set src(val: string) {
        createdSrcs.push(val);
      }
    }
    vi.stubGlobal("Image", MockImage);
    vi.mocked(invoke).mockImplementation(() => new Promise(() => {}));

    renderHook(() =>
      useAppBootstrap({
        enabled: true,
        preferencesReady: false,
        lcuInitialChecked: false,
        profileInitialReady: false,
        criticalImageUrls: ["asset://app-icon.png", "asset://aram-icon.png"],
      })
    );
    expect(createdSrcs).toEqual(["asset://app-icon.png", "asset://aram-icon.png"]);
  });
});
