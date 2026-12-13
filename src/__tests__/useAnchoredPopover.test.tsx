import { describe, it, expect, vi, afterEach } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { createPortal } from "react-dom";
import { useAnchoredPopover } from "../components/ui/useAnchoredPopover";

function TestPopoverHarness({ matchTriggerMinWidth = false }: { matchTriggerMinWidth?: boolean }) {
  const { open, isPositioned, wrapRef, triggerRef, panelRef, portalStyle, togglePopover } =
    useAnchoredPopover({
      preferredWidth: 320,
      fallbackHeight: 160,
      align: "left",
      matchTriggerMinWidth,
    });

  return (
    <div ref={wrapRef}>
      <button
        ref={triggerRef}
        type="button"
        data-testid="popover-trigger"
        onClick={togglePopover}
      >
        Toggle
      </button>
      {open &&
        createPortal(
          <div
            ref={panelRef}
            data-testid="popover-panel"
            data-positioned={isPositioned ? "true" : "false"}
            style={portalStyle}
          >
            <div data-testid="popover-scroll-inner">Content</div>
          </div>,
          document.body
        )}
    </div>
  );
}

function makeRect(top: number, left: number, width: number, height: number): DOMRect {
  return {
    top,
    left,
    width,
    height,
    right: left + width,
    bottom: top + height,
    x: left,
    y: top,
    toJSON: () => ({}),
  };
}

describe("useAnchoredPopover ResizeObserver & safe auto-close", () => {
  const originalInnerWidth = window.innerWidth;
  const originalInnerHeight = window.innerHeight;
  const originalResizeObserver = globalThis.ResizeObserver;

  afterEach(() => {
    Object.defineProperty(window, "innerWidth", { value: originalInnerWidth, configurable: true });
    Object.defineProperty(window, "innerHeight", { value: originalInnerHeight, configurable: true });
    Object.defineProperty(document, "hidden", { value: false, configurable: true });
    globalThis.ResizeObserver = originalResizeObserver;
    vi.restoreAllMocks();
  });

  it("repositions via ResizeObserver when panel or trigger dimensions change and disconnects on close", () => {
    Object.defineProperty(window, "innerWidth", { value: 840, configurable: true });
    Object.defineProperty(window, "innerHeight", { value: 600, configurable: true });

    const observed: Element[] = [];
    const disconnectSpy = vi.fn();
    let observerCallback: ResizeObserverCallback | null = null;

    globalThis.ResizeObserver = class MockResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        observerCallback = cb;
      }
      observe(target: Element) {
        observed.push(target);
      }
      unobserve() {}
      disconnect() {
        disconnectSpy();
      }
    };

    render(<TestPopoverHarness matchTriggerMinWidth />);
    const trigger = screen.getByTestId("popover-trigger");
    let triggerRect = makeRect(360, 40, 120, 32);
    vi.spyOn(trigger, "getBoundingClientRect").mockImplementation(() => triggerRect);

    fireEvent.click(trigger);

    const panel = screen.getByTestId("popover-panel");
    expect(observed).toContain(trigger);
    expect(observed).toContain(panel);
    // Initial: fallbackHeight=160 fits below (360 + 32 + 8 = 400, spaceBelow = 184)
    expect(panel.style.top).toBe("400px");
    expect(panel.style.minWidth).toBe("120px");

    // Panel grows to 260px height (overflows bottom) and trigger widens to 180px
    vi.spyOn(panel, "getBoundingClientRect").mockReturnValue(makeRect(400, 40, 320, 260));
    triggerRect = makeRect(360, 40, 180, 32);

    act(() => {
      observerCallback?.([], {} as ResizeObserver);
    });

    // Flips above trigger: 360 - 8 - 260 = 92
    expect(panel.style.top).toBe("92px");
    expect(panel.style.minWidth).toBe("180px");

    fireEvent.click(trigger);
    expect(screen.queryByTestId("popover-panel")).not.toBeInTheDocument();
    expect(disconnectSpy).toHaveBeenCalledTimes(1);
  });

  it("auto-closes when a visible trigger collapses to 0x0, scrolls out of viewport, or document becomes hidden, while ignoring internal panel scroll", () => {
    Object.defineProperty(window, "innerWidth", { value: 840, configurable: true });
    Object.defineProperty(window, "innerHeight", { value: 600, configurable: true });

    let observerCallback: ResizeObserverCallback | null = null;
    globalThis.ResizeObserver = class MockResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        observerCallback = cb;
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    };

    render(<TestPopoverHarness />);
    const trigger = screen.getByTestId("popover-trigger");
    let triggerRect = makeRect(120, 40, 120, 32);
    vi.spyOn(trigger, "getBoundingClientRect").mockImplementation(() => triggerRect);

    // Open and verify scrolling inside the panel does NOT close or reposition away
    fireEvent.click(trigger);
    expect(screen.getByTestId("popover-panel")).toBeInTheDocument();
    fireEvent.scroll(screen.getByTestId("popover-scroll-inner"));
    expect(screen.getByTestId("popover-panel")).toBeInTheDocument();

    // Scrolling the trigger completely above viewport auto-closes
    triggerRect = makeRect(-40, 40, 120, 32);
    fireEvent.scroll(window);
    expect(screen.queryByTestId("popover-panel")).not.toBeInTheDocument();

    // Reopen with normal geometry, then collapse trigger to 0x0 via ResizeObserver
    triggerRect = makeRect(120, 40, 120, 32);
    fireEvent.click(trigger);
    expect(screen.getByTestId("popover-panel")).toBeInTheDocument();

    triggerRect = makeRect(0, 0, 0, 0);
    act(() => {
      observerCallback?.([], {} as ResizeObserver);
    });
    expect(screen.queryByTestId("popover-panel")).not.toBeInTheDocument();

    // Reopen, then simulate window hidden (visibilitychange)
    triggerRect = makeRect(120, 40, 120, 32);
    fireEvent.click(trigger);
    expect(screen.getByTestId("popover-panel")).toBeInTheDocument();

    Object.defineProperty(document, "hidden", { value: true, configurable: true });
    fireEvent(document, new Event("visibilitychange"));
    expect(screen.queryByTestId("popover-panel")).not.toBeInTheDocument();
  });
});
