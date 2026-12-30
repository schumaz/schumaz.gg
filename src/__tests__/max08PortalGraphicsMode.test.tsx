import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import App from "../App";
import { Tooltip, TooltipProvider } from "../components/ui/Tooltip";
import { SkillOrderPopover } from "../components/ui/SkillOrderPopover";
import { LaneMatchupsPopover } from "../components/ui/LaneMatchupsPopover";
import { PatchProtectionModal } from "../features/settings/PatchProtectionModal";
import { defaultAppInvokeMock, resetMockAppSettings } from "./appTestFixtures";
import type { LaneMatchupsSummary, SkillOrderRecommendation } from "../types";
import shellViewportPowerCss from "../styles/shell-viewport-power.css?raw";
import modalCss from "../components/ui/Modal.css?raw";
import tooltipCss from "../components/ui/Tooltip.css?raw";
import skillOrderCardCss from "../components/ui/SkillOrderCard.css?raw";
import laneMatchupsCardCss from "../components/ui/LaneMatchupsCard.css?raw";

let eventListeners: Record<string, (event: { payload: unknown }) => void> = {};

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn().mockImplementation((cmd: string, args?: Record<string, unknown>) =>
    defaultAppInvokeMock(cmd, args)
  ),
  convertFileSrc: vi.fn((path: string, protocol = "asset") => `${protocol}://localhost/${path}`),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn().mockImplementation((event: string, cb: (payload: { payload: unknown }) => void) => {
    eventListeners[event] = cb;
    return Promise.resolve(() => {
      delete eventListeners[event];
    });
  }),
}));

const sampleSkillOrder: SkillOrderRecommendation = {
  priority: ["Q", "W", "E"],
  order: ["Q", "W", "E", "Q", "Q", "R", "Q", "Q", "W", "R", "W", "W", "W", "E", "E", "R", "E", "E"],
  play: 1200,
  win: 640,
  pick_rate: 55.2,
  win_rate: 53.3,
  abilities: [],
};

const sampleMatchups: LaneMatchupsSummary = {
  hard: [
    { champion_id: 1, key: "annie", name: "Annie", icon_url: "", play: 1000, win: 470, win_rate: 47.0 },
  ],
  favorable: [
    { champion_id: 268, key: "azir", name: "Azir", icon_url: "", play: 900, win: 495, win_rate: 55.0 },
  ],
};

describe("MAX-08.1 documentElement graphics class sync and Portal overlay coverage", () => {
  const originalHasFocus = document.hasFocus;

  beforeEach(() => {
    eventListeners = {};
    resetMockAppSettings();
    vi.mocked(invoke).mockImplementation((cmd: string, args?: unknown) =>
      defaultAppInvokeMock(cmd, args as Record<string, unknown>)
    );
    document.hasFocus = vi.fn(() => true);
    document.documentElement.classList.remove("app-minimized", "app-unfocused", "gpu-effects-disabled");
  });

  afterEach(() => {
    document.hasFocus = originalHasFocus;
    document.documentElement.classList.remove("app-minimized", "app-unfocused", "gpu-effects-disabled");
  });

  it("synchronizes app-unfocused, app-minimized, and gpu-effects-disabled on document.documentElement and cleans up on unmount", async () => {
    vi.mocked(invoke).mockImplementation((cmd: string, args?: unknown) => {
      if (cmd === "get_hardware_acceleration_status") {
        return Promise.resolve({ enabled: false, active_at_startup: false });
      }
      return defaultAppInvokeMock(cmd, args as Record<string, unknown>);
    });

    const { container, unmount } = render(<App />);

    await waitFor(() => {
      expect(document.documentElement).toHaveClass("gpu-effects-disabled");
      expect(container.querySelector("main.gpu-effects-disabled")).toBeInTheDocument();
    });

    await waitFor(() => {
      expect(eventListeners["window-minimized-changed"]).toBeDefined();
    });

    const toggleSpy = vi.spyOn(document.documentElement.classList, "toggle");
    const removeSpy = vi.spyOn(document.documentElement.classList, "remove");

    act(() => {
      window.dispatchEvent(new Event("blur"));
    });
    expect(document.documentElement).toHaveClass("app-unfocused");
    expect(document.documentElement).not.toHaveClass("app-minimized");

    act(() => {
      eventListeners["window-minimized-changed"]({ payload: true });
    });
    expect(document.documentElement).toHaveClass("app-minimized");
    expect(document.documentElement).not.toHaveClass("app-unfocused");

    act(() => {
      eventListeners["window-minimized-changed"]({ payload: false });
      window.dispatchEvent(new Event("focus"));
    });
    expect(document.documentElement).not.toHaveClass("app-minimized");
    expect(document.documentElement).not.toHaveClass("app-unfocused");
    expect(document.documentElement).toHaveClass("gpu-effects-disabled");

    // Isolating gpu-effects-disabled ensures focus/minimize transitions never toggle or remove it
    expect(toggleSpy).not.toHaveBeenCalledWith("gpu-effects-disabled", expect.anything());
    expect(removeSpy.mock.calls.flat()).not.toContain("gpu-effects-disabled");
    toggleSpy.mockRestore();
    removeSpy.mockRestore();

    unmount();
    expect(document.documentElement).not.toHaveClass("app-minimized");
    expect(document.documentElement).not.toHaveClass("app-unfocused");
    expect(document.documentElement).not.toHaveClass("gpu-effects-disabled");
  });

  it("places Modal, Tooltip, SkillOrderPopover, and LaneMatchupsPopover portals under documentElement graphics classes", () => {
    document.documentElement.classList.add("app-minimized", "gpu-effects-disabled");

    const { container } = render(
      <main className="container">
        <TooltipProvider>
          <Tooltip content={<span>Tooltip portal body</span>} ariaLabel="Tip trigger">
            <span>Hover me</span>
          </Tooltip>
        </TooltipProvider>
        <SkillOrderPopover skillOrder={sampleSkillOrder} />
        <LaneMatchupsPopover matchups={sampleMatchups} championName="Ahri" laneLabel="Meio" />
        <PatchProtectionModal onRevert={vi.fn()} onAccept={vi.fn()} />
      </main>
    );

    fireEvent.focus(screen.getByLabelText("Tip trigger"));
    fireEvent.click(screen.getByTestId("skill-order-trigger"));
    fireEvent.click(screen.getByTestId("lane-matchups-trigger"));

    const modalBackdrop = screen.getByTestId("patch-48h-disable-modal-backdrop");
    const tooltipSurface = screen.getByTestId("rich-tooltip");
    const skillOrderPopover = screen.getByTestId("skill-order-popover");
    const laneMatchupsPopover = screen.getByTestId("lane-matchups-popover");

    for (const portalEl of [modalBackdrop, tooltipSurface, skillOrderPopover, laneMatchupsPopover]) {
      expect(portalEl.parentElement).toBe(document.body);
      expect(container.querySelector("main")?.contains(portalEl)).toBe(false);
      expect(portalEl.closest(".app-minimized")).toBe(document.documentElement);
      expect(portalEl.closest(".gpu-effects-disabled")).toBe(document.documentElement);
    }
  });

  it("ensures CSS rules cover all Portal overlays for zero-GPU and gpu-effects-disabled modes", () => {
    expect(shellViewportPowerCss).toContain(".app-minimized,");
    expect(shellViewportPowerCss).toContain(".app-minimized *");
    expect(shellViewportPowerCss).toContain(".gpu-effects-disabled .modal-backdrop");
    expect(shellViewportPowerCss).toContain(".gpu-effects-disabled *");

    expect(modalCss).toContain(".gpu-effects-disabled .modal-backdrop");
    expect(modalCss).toContain(".gpu-effects-disabled .modal-dialog");
    expect(tooltipCss).toContain(".gpu-effects-disabled .ui-tooltip-surface.is-positioned");
    expect(skillOrderCardCss).toContain(".gpu-effects-disabled .skill-order-popover-panel.is-positioned");
    expect(laneMatchupsCardCss).toContain(".gpu-effects-disabled .lane-matchups-popover-panel.is-positioned");
  });
});
