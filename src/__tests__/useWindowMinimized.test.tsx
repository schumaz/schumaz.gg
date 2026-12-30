import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, renderHook, act, waitFor } from "@testing-library/react";
import { NavigationDock } from "../components/ui/NavigationDock";
import {
  resolveWindowGraphicsMode,
  useWindowGraphicsMode,
  useWindowMinimized,
} from "../hooks/useWindowMinimized";

const listeners: Record<string, (event: { payload: boolean }) => void> = {};
const mockIsFocused = vi.fn(async () => true);
const mockIsMinimized = vi.fn(async () => false);
const mockFocusUnlisten = vi.fn();
let focusChangedHandler: ((event: { payload: boolean }) => void) | undefined;

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn().mockImplementation((event: string, cb: (payload: { payload: boolean }) => void) => {
    listeners[event] = cb;
    return Promise.resolve(() => {
      delete listeners[event];
    });
  }),
}));

vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({
    isFocused: () => mockIsFocused(),
    isMinimized: () => mockIsMinimized(),
    onFocusChanged: vi.fn().mockImplementation((cb: (event: { payload: boolean }) => void) => {
      focusChangedHandler = cb;
      return Promise.resolve(() => {
        focusChangedHandler = undefined;
        mockFocusUnlisten();
      });
    }),
  }),
}));

describe("useWindowGraphicsMode, useWindowMinimized, and NavigationDock animation suspension", () => {
  const originalVisibilityDescriptor = Object.getOwnPropertyDescriptor(
    document,
    "visibilityState"
  );
  const originalHasFocus = document.hasFocus;

  const setDocumentVisibility = (state: DocumentVisibilityState) => {
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => state,
    });
    document.dispatchEvent(new Event("visibilitychange"));
  };

  beforeEach(() => {
    Object.keys(listeners).forEach((k) => delete listeners[k]);
    focusChangedHandler = undefined;
    mockIsFocused.mockReset().mockResolvedValue(true);
    mockIsMinimized.mockReset().mockResolvedValue(false);
    mockFocusUnlisten.mockReset();
    delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => "visible",
    });
    document.hasFocus = vi.fn(() => true);
    document.documentElement.classList.remove("app-minimized", "app-unfocused");
  });

  afterEach(() => {
    delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
    if (originalVisibilityDescriptor) {
      Object.defineProperty(document, "visibilityState", originalVisibilityDescriptor);
    } else {
      delete (document as unknown as Record<string, unknown>).visibilityState;
    }
    document.hasFocus = originalHasFocus;
    document.documentElement.classList.remove("app-minimized", "app-unfocused");
  });

  it("toggles .app-unfocused directly on documentElement without re-rendering and tracks zero-gpu state", async () => {
    let renderCount = 0;
    const { result, rerender, unmount } = renderHook(
      ({ phase }: { phase?: string }) => {
        renderCount += 1;
        return useWindowGraphicsMode(phase);
      },
      { initialProps: { phase: "Lobby" } }
    );
    expect(result.current.isZeroGpu).toBe(false);
    expect(result.current.shellClassName).toBe("");
    expect(document.documentElement).not.toHaveClass("app-unfocused");
    expect(document.documentElement).not.toHaveClass("app-minimized");

    await waitFor(() => {
      expect(listeners["window-minimized-changed"]).toBeDefined();
    });

    const rendersBeforeAltTab = renderCount;

    // Alt-Tab focus loss toggles .app-unfocused directly on <html> with zero React re-renders
    act(() => {
      window.dispatchEvent(new Event("blur"));
    });
    expect(renderCount).toBe(rendersBeforeAltTab);
    expect(result.current.isZeroGpu).toBe(false);
    expect(result.current.shellClassName).toBe("");
    expect(document.documentElement).toHaveClass("app-unfocused");
    expect(document.documentElement).not.toHaveClass("app-minimized");

    // Alt-Tab back removes .app-unfocused with zero React re-renders
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(renderCount).toBe(rendersBeforeAltTab);
    expect(document.documentElement).not.toHaveClass("app-unfocused");

    // Blur then minimize -> zero-gpu replaces .app-unfocused with .app-minimized
    act(() => {
      window.dispatchEvent(new Event("blur"));
      listeners["window-minimized-changed"]({ payload: true });
    });
    expect(result.current.isZeroGpu).toBe(true);
    expect(result.current.shellClassName).toBe("app-minimized");
    expect(document.documentElement).toHaveClass("app-minimized");
    expect(document.documentElement).not.toHaveClass("app-unfocused");

    // Restored while still unfocused -> restores .app-unfocused until focus returns
    act(() => {
      listeners["window-minimized-changed"]({ payload: false });
    });
    expect(result.current.isZeroGpu).toBe(false);
    expect(document.documentElement).not.toHaveClass("app-minimized");
    expect(document.documentElement).toHaveClass("app-unfocused");

    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(document.documentElement).not.toHaveClass("app-unfocused");

    // Hidden via document visibilitychange -> zero-gpu
    act(() => {
      setDocumentVisibility("hidden");
    });
    expect(result.current.isZeroGpu).toBe(true);
    expect(document.documentElement).toHaveClass("app-minimized");

    act(() => {
      setDocumentVisibility("visible");
    });
    expect(result.current.isZeroGpu).toBe(false);
    expect(document.documentElement).not.toHaveClass("app-minimized");

    // Active game phases -> zero-gpu even while visible and focused
    for (const phase of ["GameStart", "InProgress", "Reconnect"]) {
      rerender({ phase });
      expect(result.current.isInGame).toBe(true);
      expect(result.current.isZeroGpu).toBe(true);
      expect(document.documentElement).toHaveClass("app-minimized");
    }

    rerender({ phase: "WaitingForStats" });
    expect(result.current.isInGame).toBe(false);
    expect(result.current.isZeroGpu).toBe(false);
    expect(document.documentElement).not.toHaveClass("app-minimized");

    unmount();
    expect(listeners["window-minimized-changed"]).toBeUndefined();
    expect(document.documentElement).not.toHaveClass("app-minimized");
    expect(document.documentElement).not.toHaveClass("app-unfocused");
  });

  it("keeps useWindowMinimized false when merely unfocused side-by-side", () => {
    document.hasFocus = vi.fn(() => false);
    const { result, rerender } = renderHook(
      ({ phase }: { phase?: string }) => useWindowMinimized(phase),
      { initialProps: { phase: "ChampSelect" } }
    );
    expect(result.current).toBe(false);
    expect(document.documentElement).toHaveClass("app-unfocused");

    rerender({ phase: "InProgress" });
    expect(result.current).toBe(true);
    expect(document.documentElement).toHaveClass("app-minimized");
    expect(document.documentElement).not.toHaveClass("app-unfocused");

    expect(
      resolveWindowGraphicsMode({
        isDocumentHidden: false,
        isWindowMinimized: false,
        isWindowUnfocused: true,
        gameflowPhase: "ChampSelect",
      })
    ).toBe("unfocused");
  });

  it("renders NavigationDock with static styling and zero dock beam animation nodes", () => {
    const { container } = render(
      <NavigationDock activeTab="profile" onTabChange={vi.fn()} />
    );
    expect(container.querySelector(".floating-dock")).toBeInTheDocument();
    expect(container.querySelector(".dock-beam-wrap")).not.toBeInTheDocument();
    expect(container.querySelector(".dock-beam-glow")).not.toBeInTheDocument();
  });

  it("syncs .app-unfocused from native Tauri onFocusChanged and initial isFocused without re-rendering", async () => {
    (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
    mockIsFocused.mockResolvedValueOnce(false);
    mockIsMinimized.mockResolvedValueOnce(false);

    let renderCount = 0;
    const { result, unmount } = renderHook(() => {
      renderCount += 1;
      return useWindowGraphicsMode("Lobby");
    });

    await waitFor(() => {
      expect(document.documentElement).toHaveClass("app-unfocused");
    });
    expect(result.current.isZeroGpu).toBe(false);
    expect(result.current.shellClassName).toBe("");
    expect(focusChangedHandler).toBeDefined();
    const rendersAfterMount = renderCount;

    act(() => {
      focusChangedHandler?.({ payload: true });
    });
    expect(renderCount).toBe(rendersAfterMount);
    expect(document.documentElement).not.toHaveClass("app-unfocused");

    act(() => {
      focusChangedHandler?.({ payload: false });
    });
    expect(renderCount).toBe(rendersAfterMount);
    expect(document.documentElement).toHaveClass("app-unfocused");

    unmount();
    expect(mockFocusUnlisten).toHaveBeenCalledTimes(1);
    expect(document.documentElement).not.toHaveClass("app-unfocused");
  });
});
