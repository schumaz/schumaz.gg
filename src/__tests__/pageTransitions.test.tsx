import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, renderHook, screen } from "@testing-library/react";
import App from "../App";
import { defaultAppInvokeMock, resetMockAppSettings } from "./appTestFixtures";
import {
  TAB_TRANSITION_CLEANUP_MS,
  useTabTransition,
} from "../hooks/useTabTransition";
import {
  SUBVIEW_MOTION_CLEANUP_MS,
  useSubviewTransition,
} from "../hooks/useSubviewTransition";
import type { ActiveTab } from "../types";
import pageTransitionsCss from "../styles/page-transitions.css?raw";
import shellViewportPowerCss from "../styles/shell-viewport-power.css?raw";
import profileTabCss from "../features/profile/ProfileTab.css?raw";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn().mockImplementation((cmd: string, args?: Record<string, unknown>) =>
    defaultAppInvokeMock(cmd, args)
  ),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn().mockResolvedValue(() => Promise.resolve()),
}));

describe("Page & Subview Transitions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetMockAppSettings();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("tracks synchronous tab enter/exit direction, cancels stale timers on rapid switch, and respects disabled", () => {
    vi.useFakeTimers();
    const { result, rerender } = renderHook(
      ({ tab, disabled = false }: { tab: ActiveTab; disabled?: boolean }) =>
        useTabTransition(tab, disabled),
      { initialProps: { tab: "profile" as ActiveTab, disabled: false } }
    );

    expect(result.current).toEqual({
      enteringTab: null,
      exitingTab: null,
      direction: "forward",
    });

    rerender({ tab: "ranked", disabled: false });
    expect(result.current).toEqual({
      enteringTab: "ranked",
      exitingTab: "profile",
      direction: "forward",
    });

    act(() => {
      vi.advanceTimersByTime(100);
    });
    rerender({ tab: "runes", disabled: false });
    expect(result.current).toEqual({
      enteringTab: "runes",
      exitingTab: "ranked",
      direction: "backward",
    });

    act(() => {
      vi.advanceTimersByTime(TAB_TRANSITION_CLEANUP_MS - 1);
    });
    expect(result.current.enteringTab).toBe("runes");

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current).toEqual({
      enteringTab: null,
      exitingTab: null,
      direction: "backward",
    });

    rerender({ tab: "settings", disabled: false });
    expect(result.current.enteringTab).toBe("settings");
    rerender({ tab: "settings", disabled: true });
    expect(result.current).toEqual({
      enteringTab: null,
      exitingTab: null,
      direction: "forward",
    });
  });

  it("commits tab transition attributes in a single render pass without synchronous double-renders", () => {
    vi.useFakeTimers();
    const committedStates: Array<{
      renderCount: number;
      enteringTab: ActiveTab | null;
      exitingTab: ActiveTab | null;
      direction: string;
    }> = [];
    let renders = 0;

    const { rerender } = renderHook(
      ({ tab }: { tab: ActiveTab }) => {
        renders += 1;
        const state = useTabTransition(tab, false);
        committedStates.push({ renderCount: renders, ...state });
        return state;
      },
      { initialProps: { tab: "profile" as ActiveTab } }
    );

    expect(renders).toBe(1);
    rerender({ tab: "ranked" });
    expect(renders).toBe(2);
    expect(committedStates[1]).toEqual({
      renderCount: 2,
      enteringTab: "ranked",
      exitingTab: "profile",
      direction: "forward",
    });

    // Re-rendering with the same activeTab does not emit a new transition or extra render
    rerender({ tab: "ranked" });
    expect(renders).toBe(3);
    expect(committedStates[2]).toEqual({
      renderCount: 3,
      enteringTab: "ranked",
      exitingTab: "profile",
      direction: "forward",
    });

    act(() => {
      vi.advanceTimersByTime(TAB_TRANSITION_CLEANUP_MS);
    });
    expect(renders).toBe(4);
    expect(committedStates[3]).toEqual({
      renderCount: 4,
      enteringTab: null,
      exitingTab: null,
      direction: "forward",
    });
  });

  it("animates intra-tab subviews in a single render only while the tab stays active", () => {
    vi.useFakeTimers();
    let renders = 0;
    const { result, rerender } = renderHook(
      ({ viewKey, rank, active, axis = "depth" }: {
        viewKey: string; rank: number; active: boolean; axis?: "depth" | "horizontal";
      }) => {
        renders += 1;
        return useSubviewTransition(viewKey, rank, active, axis);
      },
      { initialProps: { viewKey: "list", rank: 0, active: false, axis: "depth" } }
    );

    expect(result.current).toBe("");
    expect(renders).toBe(1);

    // Cross-tab jump that activates tab and sets detail simultaneously must not double-animate
    rerender({ viewKey: "detail:103", rank: 1, active: true, axis: "depth" });
    expect(result.current).toBe("");
    expect(renders).toBe(2);

    rerender({ viewKey: "list", rank: 0, active: true, axis: "depth" });
    expect(result.current).toBe("subview-enter-back");
    expect(renders).toBe(3);

    act(() => { vi.advanceTimersByTime(SUBVIEW_MOTION_CLEANUP_MS); });
    expect(result.current).toBe("");
    expect(renders).toBe(4);
    rerender({ viewKey: "detail:103", rank: 1, active: true, axis: "depth" });
    expect(result.current).toBe("subview-enter-forward");
    expect(renders).toBe(5);

    rerender({ viewKey: "augments", rank: 0, active: true, axis: "horizontal" });
    expect(result.current).toBe("subview-enter-swap-back");
    expect(renders).toBe(6);

    rerender({ viewKey: "build", rank: 1, active: true, axis: "horizontal" });
    expect(result.current).toBe("subview-enter-swap-forward");
    expect(renders).toBe(7);
    // Deactivating mid-animation clears immediately without resurrecting on return
    rerender({ viewKey: "build", rank: 1, active: false, axis: "horizontal" });
    expect(result.current).toBe("");
    rerender({ viewKey: "build", rank: 1, active: true, axis: "horizontal" });
    expect(result.current).toBe("");
    expect(renders).toBe(9);
  });

  it("synchronously sets and cleans up .tabs-viewport transition attributes in App", async () => {
    vi.useFakeTimers();
    render(<App />);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    const viewport = document.querySelector(".tabs-viewport") as HTMLElement;
    expect(viewport).not.toBeNull();
    expect(viewport).not.toHaveAttribute("data-entering-tab");
    expect(viewport).not.toHaveAttribute("data-exiting-tab");

    fireEvent.click(screen.getByRole("button", { name: /^ranqueada$/i }));
    expect(viewport).toHaveAttribute("data-entering-tab", "ranked");
    expect(viewport).toHaveAttribute("data-exiting-tab", "profile");
    expect(viewport).toHaveAttribute("data-transition-dir", "forward");

    fireEvent.click(screen.getByRole("button", { name: /^runas$/i }));
    expect(viewport).toHaveAttribute("data-entering-tab", "runes");
    expect(viewport).toHaveAttribute("data-exiting-tab", "ranked");
    expect(viewport).toHaveAttribute("data-transition-dir", "backward");

    fireEvent.click(screen.getByRole("button", { name: /^perfil$/i }));
    expect(viewport).not.toHaveAttribute("data-entering-tab");
    expect(viewport).not.toHaveAttribute("data-exiting-tab");
    expect(viewport).not.toHaveAttribute("data-transition-dir");
    await act(async () => { await vi.advanceTimersByTimeAsync(TAB_TRANSITION_CLEANUP_MS); });
  });

  it("enforces compositor-only keyframes, parked content-visibility, software fallback, and reduced motion", () => {
    const keyframeBlocks = pageTransitionsCss.match(/@keyframes\s+\w+\s*\{[\s\S]*?\n\}/g) ?? [];
    expect(keyframeBlocks.length).toBeGreaterThanOrEqual(8);
    for (const block of keyframeBlocks) {
      expect(block).not.toMatch(/\b(left|top|width|height|filter|backdrop-filter)\s*:/);
    }

    expect(shellViewportPowerCss).toContain('data-exiting-tab="profile"');
    expect(shellViewportPowerCss).toContain(".tabs-viewport[data-transition-dir] .tab-content .card::before");
    expect(shellViewportPowerCss).not.toContain("data-fading-tab");
    expect(shellViewportPowerCss).toMatch(/content-visibility:\s*hidden/);
    expect(shellViewportPowerCss).toMatch(/contain-intrinsic-block-size:\s*600px/);
    expect(pageTransitionsCss).not.toContain('[data-entering-tab="profile"]');
    expect(pageTransitionsCss).toMatch(/\.tabs-viewport\[data-transition-dir\]\[data-exiting-tab="profile"\]\s*>\s*\[data-tab="profile"\]\.inactive-tab\s*\{[^}]*animation:\s*tabFadeExit/);
    expect(pageTransitionsCss).not.toMatch(/\.profile-layout\s*\{[^}]*subviewDrillIn/);
    expect(pageTransitionsCss).toMatch(
      /\.gpu-effects-disabled\s+\.tabs-viewport\[data-transition-dir\]\[data-entering-tab\][^}]*animation:\s*tabFadeEnter/
    );
    expect(pageTransitionsCss).toMatch(
      /\.gpu-effects-disabled\s+\.tabs-viewport\[data-transition-dir\]\[data-exiting-tab\][^}]*animation:\s*tabFadeExit/
    );
    expect(pageTransitionsCss).toMatch(
      /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*animation:\s*none\s*!important;\s*transition:\s*none\s*!important;/
    );
    expect(profileTabCss).toMatch(/\.profile-wallpaper-backdrop\s*\{[^}]*transition:\s*none;/);
    expect(profileTabCss).toMatch(/\.profile-wallpaper-backdrop\.is-hidden\s*\{[\s\S]*transition:\s*opacity\s+var\(--motion-wallpaper-exit-duration/);
    expect(profileTabCss).toMatch(/\.profile-wallpaper-backdrop\.is-hidden\s*\{[^}]*content-visibility:\s*hidden;[^}]*transition-behavior:\s*allow-discrete;/);
  });
});
