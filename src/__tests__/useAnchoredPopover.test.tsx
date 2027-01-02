import { describe, it, expect, vi, afterEach } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { createPortal } from "react-dom";
import { computeAnchoredPopoverPosition, useAnchoredPopover } from "../components/ui/useAnchoredPopover";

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
  return { top, left, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) };
}

function mockAnimationFrames() {
  let nextId = 1;
  const callbacks = new Map<number, FrameRequestCallback>();
  const requestSpy = vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
    const id = nextId++;
    callbacks.set(id, cb);
    return id;
  });
  const cancelSpy = vi.spyOn(window, "cancelAnimationFrame").mockImplementation((id) => { callbacks.delete(id); });
  const flush = () => {
    const batch = Array.from(callbacks.values());
    callbacks.clear();
    act(() => { for (const cb of batch) cb(performance.now()); });
  };
  return { requestSpy, cancelSpy, flush };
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

  it("repositions via rAF-coalesced ResizeObserver, registers passive capture scroll listener, skips getComputedStyle when sized, and cleans up on close", () => {
    Object.defineProperty(window, "innerWidth", { value: 840, configurable: true });
    Object.defineProperty(window, "innerHeight", { value: 600, configurable: true });

    const raf = mockAnimationFrames();
    const addListenerSpy = vi.spyOn(window, "addEventListener");
    const getComputedStyleSpy = vi.spyOn(window, "getComputedStyle");

    const observed: Element[] = [];
    const disconnectSpy = vi.fn();
    const observerState: { callback: ResizeObserverCallback | null } = { callback: null };

    globalThis.ResizeObserver = class MockResizeObserver {
      constructor(cb: ResizeObserverCallback) { observerState.callback = cb; }
      observe(target: Element) { observed.push(target); }
      unobserve() {}
      disconnect() { disconnectSpy(); }
    };

    render(<TestPopoverHarness matchTriggerMinWidth />);
    const trigger = screen.getByTestId("popover-trigger");
    let triggerRect = makeRect(360, 40, 120, 32);
    vi.spyOn(trigger, "getBoundingClientRect").mockImplementation(() => triggerRect);

    fireEvent.click(trigger);

    const panel = screen.getByTestId("popover-panel");
    expect(observed).toContain(trigger);
    expect(observed).toContain(panel);
    expect(addListenerSpy).toHaveBeenCalledWith(
      "scroll",
      expect.any(Function),
      { capture: true, passive: true }
    );
    expect(getComputedStyleSpy).not.toHaveBeenCalled();
    // Initial: fallbackHeight=160 fits below (360 + 32 + 8 = 400, spaceBelow = 184)
    expect(panel.style.top).toBe("400px");
    expect(panel.style.minWidth).toBe("120px");

    // Panel grows to 260px height (overflows bottom) and trigger widens to 180px
    vi.spyOn(panel, "getBoundingClientRect").mockReturnValue(makeRect(400, 40, 320, 260));
    triggerRect = makeRect(360, 40, 180, 32);

    observerState.callback?.([], {} as ResizeObserver);
    observerState.callback?.([], {} as ResizeObserver);
    fireEvent.resize(window);
    expect(raf.requestSpy).toHaveBeenCalledTimes(1);
    expect(panel.style.top).toBe("400px");

    raf.flush();

    // Flips above trigger: 360 - 8 - 260 = 92
    expect(panel.style.top).toBe("92px");
    expect(panel.style.minWidth).toBe("180px");
    expect(getComputedStyleSpy).not.toHaveBeenCalled();

    // Closing while a frame is queued cancels the pending rAF
    fireEvent.resize(window);
    fireEvent.click(trigger);
    expect(raf.cancelSpy).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("popover-panel")).not.toBeInTheDocument();
    expect(disconnectSpy).toHaveBeenCalledTimes(1);
  });

  it("auto-closes when a visible trigger collapses to 0x0, scrolls out of viewport, or document becomes hidden, while ignoring internal panel scroll", () => {
    Object.defineProperty(window, "innerWidth", { value: 840, configurable: true });
    Object.defineProperty(window, "innerHeight", { value: 600, configurable: true });

    const raf = mockAnimationFrames();
    const observerState: { callback: ResizeObserverCallback | null } = { callback: null };
    globalThis.ResizeObserver = class MockResizeObserver {
      constructor(cb: ResizeObserverCallback) { observerState.callback = cb; }
      observe() {}
      unobserve() {}
      disconnect() {}
    };

    render(<TestPopoverHarness />);
    const trigger = screen.getByTestId("popover-trigger");
    let triggerRect = makeRect(120, 40, 120, 32);
    vi.spyOn(trigger, "getBoundingClientRect").mockImplementation(() => triggerRect);

    // Open and verify scrolling inside the panel does NOT close or schedule a reposition
    fireEvent.click(trigger);
    expect(screen.getByTestId("popover-panel")).toBeInTheDocument();
    fireEvent.scroll(screen.getByTestId("popover-scroll-inner"));
    expect(raf.requestSpy).not.toHaveBeenCalled();
    expect(screen.getByTestId("popover-panel")).toBeInTheDocument();

    // Scrolling the trigger completely above viewport auto-closes on next animation frame
    triggerRect = makeRect(-40, 40, 120, 32);
    fireEvent.scroll(window);
    raf.flush();
    expect(screen.queryByTestId("popover-panel")).not.toBeInTheDocument();

    // Reopen with normal geometry, then collapse trigger to 0x0 via ResizeObserver
    triggerRect = makeRect(120, 40, 120, 32);
    fireEvent.click(trigger);
    expect(screen.getByTestId("popover-panel")).toBeInTheDocument();

    triggerRect = makeRect(0, 0, 0, 0);
    observerState.callback?.([], {} as ResizeObserver);
    raf.flush();
    expect(screen.queryByTestId("popover-panel")).not.toBeInTheDocument();

    // Reopen, then simulate window hidden (visibilitychange)
    triggerRect = makeRect(120, 40, 120, 32);
    fireEvent.click(trigger);
    expect(screen.getByTestId("popover-panel")).toBeInTheDocument();

    Object.defineProperty(document, "hidden", { value: true, configurable: true });
    fireEvent(document, new Event("visibilitychange"));
    expect(screen.queryByTestId("popover-panel")).not.toBeInTheDocument();
  });

  it("computes dynamic maxHeight, flips above trigger, and clears floating-dock across 1092x566, 1024x528, and 910x464", () => {
    const viewports = [
      { width: 1092, height: 566 },
      { width: 1024, height: 528 },
      { width: 910, height: 464 },
    ];
    for (const vp of viewports) {
      // Trigger near upper area -> opens below with maxHeight capped above floating-dock clearance (52px)
      const below = computeAnchoredPopoverPosition(
        makeRect(130, 620, 140, 30),
        { width: 320, height: 360 },
        vp,
        { preferredWidth: 320, bottomInset: 52 }
      );
      expect(below.top).toBe(168);
      expect(below.maxHeight).toBe(vp.height - 160 - 8 - 52);
      expect(below.top + below.maxHeight).toBeLessThanOrEqual(vp.height - 52);

      // Trigger near lower half -> flips above without overlapping trigger
      const triggerTop = vp.height - 140;
      const above = computeAnchoredPopoverPosition(
        makeRect(triggerTop, 620, 140, 30),
        { width: 320, height: 360 },
        vp,
        { preferredWidth: 320, bottomInset: 52 }
      );
      const expectedSpaceAbove = triggerTop - 8 - 16;
      const expectedEffectiveH = Math.min(360, expectedSpaceAbove);
      expect(above.maxHeight).toBe(expectedSpaceAbove);
      expect(above.top).toBe(triggerTop - 8 - expectedEffectiveH);
      expect(above.top).toBeGreaterThanOrEqual(16);
      expect(above.top + expectedEffectiveH).toBeLessThanOrEqual(triggerTop - 8);
    }

    // Hook applies portalStyle.maxHeight respecting a mounted .floating-dock
    Object.defineProperty(window, "innerWidth", { value: 910, configurable: true });
    Object.defineProperty(window, "innerHeight", { value: 464, configurable: true });
    const dock = document.createElement("nav");
    dock.className = "floating-dock";
    document.body.appendChild(dock);
    vi.spyOn(dock, "getBoundingClientRect").mockReturnValue(makeRect(420, 180, 550, 40));
    try {
      render(<TestPopoverHarness />);
      const trigger = screen.getByTestId("popover-trigger");
      vi.spyOn(trigger, "getBoundingClientRect").mockReturnValue(makeRect(140, 40, 120, 32));
      fireEvent.click(trigger);
      const panel = screen.getByTestId("popover-panel");
      // bottomInset = 464 - 420 + 8 = 52 -> spaceBelow = 464 - 172 - 8 - 52 = 232
      expect(panel.style.top).toBe("180px");
      expect(panel.style.maxHeight).toBe("232px");
    } finally {
      dock.remove();
    }
  });
});
