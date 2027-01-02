// @ts-expect-error type error without @types/node package
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render } from "@testing-library/react";
import { NavigationDock } from "../components/ui/NavigationDock";
import type { ActiveTab } from "../types";
import tokensShellCss from "../styles/tokens-shell.css?raw";
import shellViewportPowerCss from "../styles/shell-viewport-power.css?raw";
import settingsTabCss from "../features/settings/SettingsTab.css?raw";
import profileTabCss from "../features/profile/ProfileTab.css?raw";
import navigationDockCss from "../styles/navigation-dock.css?raw";

let injectedStyleEl: HTMLStyleElement | null = null;

afterEach(() => {
  injectedStyleEl?.remove();
  injectedStyleEl = null;
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function collectCssFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = `${dir}/${entry.name}`;
    if (entry.isDirectory()) {
      results.push(...collectCssFiles(fullPath));
    } else if (entry.isFile() && entry.name.endsWith(".css")) {
      results.push(fullPath);
    }
  }
  return results;
}

describe("NavigationDock unified static amethyst stylesheet", () => {
  it("keeps all dock styling in src/styles/navigation-dock.css and removes duplicates", () => {
    const appCss = readFileSync("src/App.css", "utf8") as string;
    expect(appCss).toContain('@import "./styles/navigation-dock.css";');

    expect(existsSync("src/components/ui/NavigationDock.css")).toBe(false);

    expect(navigationDockCss).toContain("--dock-surface-base: #0d0e12;");
    expect(navigationDockCss).toContain("--dock-surface-gradient:");
    expect(navigationDockCss).toContain("--dock-border-gradient:");
    expect(navigationDockCss).toContain("--dock-shadow:");
    expect(navigationDockCss).toContain("background-color: var(--dock-surface-base);");
    expect(navigationDockCss).toContain("background-clip: padding-box, border-box;");
    expect(navigationDockCss).not.toContain("backdrop-filter");
    expect(navigationDockCss).toMatch(/\.dock-active-pill\.is-animated\s*\{[^}]*transition:\s*transform\b/);
    expect(navigationDockCss).not.toMatch(/\.dock-active-pill\.is-animated\s*\{[^}]*\bwidth\b/);

    const dockSelectorPattern = /\.(floating-dock|dock-btn|dock-icon|dock-icon-img)\b/;
    const cssFiles = collectCssFiles("src");
    const matchingFiles = cssFiles.filter((filePath) => {
      const content = readFileSync(filePath, "utf8") as string;
      return dockSelectorPattern.test(content);
    });

    expect(matchingFiles).toEqual(["src/styles/navigation-dock.css"]);
  });

  it("renders identical dock surface, gradient, border, shadow, and backdropFilter across all shell states", () => {
    injectedStyleEl = document.createElement("style");
    injectedStyleEl.textContent = [
      tokensShellCss,
      shellViewportPowerCss,
      settingsTabCss,
      profileTabCss,
      navigationDockCss,
    ].join("\n");
    document.head.appendChild(injectedStyleEl);

    const states: Array<{ className: string; activeTab: ActiveTab }> = [
      { className: "container profile-active", activeTab: "profile" },
      { className: "container profile-active profile-blur-off", activeTab: "profile" },
      { className: "container gpu-effects-disabled", activeTab: "runes" },
      { className: "container", activeTab: "runes" },
    ];

    const computedSnapshots = states.map(({ className, activeTab }) => {
      const { container, unmount } = render(
        <main className={className}>
          <NavigationDock activeTab={activeTab} onTabChange={vi.fn()} />
        </main>
      );
      const dock = container.querySelector(".floating-dock") as HTMLElement;
      expect(dock).not.toBeNull();
      const style = window.getComputedStyle(dock);
      const snapshot = {
        backgroundColor: style.backgroundColor,
        backgroundImage: style.backgroundImage,
        borderTopColor: style.borderTopColor,
        boxShadow: style.boxShadow,
        backdropFilter: style.backdropFilter,
      };
      unmount();
      return snapshot;
    });

    const [profileSnapshot, ...otherSnapshots] = computedSnapshots;
    expect(profileSnapshot.backgroundColor).not.toBe("");
    expect(profileSnapshot.backgroundColor).not.toBe("transparent");
    expect(profileSnapshot.backgroundColor).not.toBe("rgba(0, 0, 0, 0)");

    for (const snapshot of otherSnapshots) {
      expect(snapshot).toEqual(profileSnapshot);
    }
  });

  it("removes .is-animated from .dock-active-pill on transitionend and via fallback timer", () => {
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(110);
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(36);
    vi.spyOn(HTMLElement.prototype, "offsetLeft", "get").mockImplementation(function (this: HTMLElement) {
      return this.getAttribute("aria-current") === "page" && this.textContent?.includes("Run") ? 120 : 8;
    });
    vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockReturnValue(5);

    const { container, rerender } = render(
      <NavigationDock activeTab="profile" onTabChange={vi.fn()} />
    );

    const initialPill = container.querySelector(".dock-active-pill") as HTMLElement;
    expect(initialPill).not.toBeNull();
    expect(initialPill).not.toHaveClass("is-animated");

    rerender(<NavigationDock activeTab="runes" onTabChange={vi.fn()} />);
    const animatedPill = container.querySelector(".dock-active-pill") as HTMLElement;
    expect(animatedPill).toHaveClass("is-animated");

    const widthEndEvent = new Event("transitionend", { bubbles: true });
    Object.defineProperty(widthEndEvent, "propertyName", { value: "width" });
    fireEvent(animatedPill, widthEndEvent);
    expect(animatedPill).toHaveClass("is-animated");

    fireEvent.transitionEnd(animatedPill);
    expect(animatedPill).not.toHaveClass("is-animated");

    vi.useFakeTimers();
    rerender(<NavigationDock activeTab="ranked" onTabChange={vi.fn()} />);
    expect(container.querySelector(".dock-active-pill")).toHaveClass("is-animated");

    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(container.querySelector(".dock-active-pill")).not.toHaveClass("is-animated");
  });

  it("renders a static amethyst dot on the Runas button only when Champ Select is active outside the Runas tab", () => {
    injectedStyleEl = document.createElement("style");
    injectedStyleEl.textContent = `${tokensShellCss}\n${navigationDockCss}`;
    document.head.appendChild(injectedStyleEl);

    const { container, rerender } = render(
      <NavigationDock activeTab="profile" onTabChange={vi.fn()} hasActiveChampSelect />
    );

    const runesBtn = container.querySelector('button[aria-keyshortcuts="Control+2"]') as HTMLButtonElement;
    expect(runesBtn).toHaveAccessibleName(/^runas$/i);

    const dot = container.querySelector('[data-testid="dock-runes-champ-select-dot"]') as HTMLElement;
    expect(dot).not.toBeNull();
    expect(runesBtn.contains(dot)).toBe(true);
    expect(dot).toHaveClass("dock-champ-select-dot");
    expect(dot).toHaveAttribute("aria-hidden", "true");

    const dotStyle = window.getComputedStyle(dot);
    expect(dotStyle.animationName).toBe("none");
    expect(dotStyle.transitionProperty).toBe("none");

    rerender(<NavigationDock activeTab="runes" onTabChange={vi.fn()} hasActiveChampSelect />);
    expect(container.querySelector('[data-testid="dock-runes-champ-select-dot"]')).toBeNull();

    rerender(<NavigationDock activeTab="profile" onTabChange={vi.fn()} hasActiveChampSelect={false} />);
    expect(container.querySelector('[data-testid="dock-runes-champ-select-dot"]')).toBeNull();
  });

  it("coalesces ResizeObserver updates via requestAnimationFrame and cancels pending frame on unmount", () => {
    const originalResizeObserver = globalThis.ResizeObserver;
    const observerState: { callback: ResizeObserverCallback | null } = { callback: null };
    globalThis.ResizeObserver = class MockResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        observerState.callback = cb;
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    };

    const rafCallbacks: FrameRequestCallback[] = [];
    const requestSpy = vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      rafCallbacks.push(cb);
      return rafCallbacks.length;
    });
    const cancelSpy = vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});

    let currentLeft = 8;
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(110);
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(36);
    vi.spyOn(HTMLElement.prototype, "offsetLeft", "get").mockImplementation(() => currentLeft);
    vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockReturnValue(5);

    try {
      const { container, unmount } = render(
        <NavigationDock activeTab="profile" onTabChange={vi.fn()} />
      );

      currentLeft = 64;
      observerState.callback?.([], {} as ResizeObserver);
      observerState.callback?.([], {} as ResizeObserver);
      expect(requestSpy).toHaveBeenCalledTimes(1);

      act(() => {
        rafCallbacks.shift()?.(performance.now());
      });
      const pill = container.querySelector(".dock-active-pill") as HTMLElement;
      expect(pill.style.transform).toContain("64px");

      observerState.callback?.([], {} as ResizeObserver);
      unmount();
      expect(cancelSpy).toHaveBeenCalledTimes(1);
    } finally {
      globalThis.ResizeObserver = originalResizeObserver;
    }
  });
});
