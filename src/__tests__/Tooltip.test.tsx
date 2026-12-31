import { describe, it, expect, vi, afterEach } from "vitest";
import { act, render, screen, fireEvent } from "@testing-library/react";
import {
  DEFAULT_TOOLTIP_HANDOFF_WINDOW_MS,
  DEFAULT_TOOLTIP_OPEN_DELAY_MS,
  Tooltip,
  TooltipProvider,
} from "../components/ui/Tooltip";
import { computeTooltipPosition } from "../components/ui/tooltipPosition";

describe("computeTooltipPosition", () => {
  const viewport = { width: 1000, height: 700 };
  const tooltipSize = { width: 220, height: 90 };

  it("places tooltip above trigger when top space is sufficient and clamps horizontally inside viewport", () => {
    const pos = computeTooltipPosition(
      { top: 300, left: 480, width: 40, height: 40, right: 520, bottom: 340 },
      tooltipSize,
      viewport,
      "top"
    );

    expect(pos.placement).toBe("top");
    expect(pos.top).toBe(300 - 90 - 8);
    expect(pos.left).toBe(390);
    expect(pos.arrowOffset).toBe(110);
  });

  it("flips to bottom when trigger is near the top edge and clamps left/right within viewport lock", () => {
    const topLeft = computeTooltipPosition(
      { top: 12, left: 6, width: 32, height: 32, right: 38, bottom: 44 },
      tooltipSize,
      viewport,
      "top"
    );

    expect(topLeft.placement).toBe("bottom");
    expect(topLeft.top).toBe(44 + 8);
    expect(topLeft.left).toBe(10);
    expect(topLeft.left + tooltipSize.width).toBeLessThanOrEqual(viewport.width - 10);

    const topRight = computeTooltipPosition(
      { top: 200, left: 960, width: 32, height: 32, right: 992, bottom: 232 },
      tooltipSize,
      viewport,
      "top"
    );

    expect(topRight.left + tooltipSize.width).toBeLessThanOrEqual(viewport.width - 10);
    expect(topRight.arrowOffset).toBeGreaterThanOrEqual(14);
    expect(topRight.arrowOffset).toBeLessThanOrEqual(tooltipSize.width - 14);
  });
});

describe("Tooltip component", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("delays hover open via hover-intent, opens immediately on focus, links aria-describedby, and closes on blur or Escape", () => {
    vi.useFakeTimers();

    render(
      <Tooltip content={<span>Rich details</span>} ariaLabel="Item slot">
        <span>Target</span>
      </Tooltip>
    );

    const trigger = screen.getByLabelText("Item slot");
    expect(trigger).toHaveAttribute("tabindex", "0");
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();

    fireEvent.mouseEnter(trigger);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(DEFAULT_TOOLTIP_OPEN_DELAY_MS - 10);
    });
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(10);
    });
    const tooltip = screen.getByRole("tooltip");
    expect(tooltip).toHaveTextContent("Rich details");
    expect(trigger).toHaveAttribute("aria-describedby", tooltip.id);

    fireEvent.mouseLeave(trigger);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();

    fireEvent.focus(trigger);
    expect(screen.getByRole("tooltip")).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();

    fireEvent.focus(trigger);
    expect(screen.getByRole("tooltip")).toBeInTheDocument();
    fireEvent.blur(trigger);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("cancels pending hover-intent on quick mouse sweep without invoking lazy content factory", () => {
    vi.useFakeTimers();
    const contentFactory = vi.fn(() => <span>Lazy body</span>);

    render(
      <TooltipProvider>
        <Tooltip content={contentFactory} ariaLabel="Sweep icon">
          <span>Icon</span>
        </Tooltip>
      </TooltipProvider>
    );

    const trigger = screen.getByLabelText("Sweep icon");
    expect(contentFactory).not.toHaveBeenCalled();

    fireEvent.mouseEnter(trigger);
    act(() => {
      vi.advanceTimersByTime(50);
    });
    fireEvent.mouseLeave(trigger);
    act(() => {
      vi.advanceTimersByTime(DEFAULT_TOOLTIP_OPEN_DELAY_MS * 2);
    });

    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    expect(contentFactory).not.toHaveBeenCalled();

    fireEvent.mouseEnter(trigger);
    act(() => {
      vi.advanceTimersByTime(DEFAULT_TOOLTIP_OPEN_DELAY_MS);
    });
    expect(contentFactory).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("tooltip")).toHaveTextContent("Lazy body");
  });

  it("reuses a single portal inside TooltipProvider and performs instant warm handoff between adjacent triggers", () => {
    vi.useFakeTimers();

    render(
      <TooltipProvider>
        <Tooltip content={() => <span>First item</span>} ariaLabel="Item A">
          <span>A</span>
        </Tooltip>
        <Tooltip content={() => <span>Second item</span>} ariaLabel="Item B">
          <span>B</span>
        </Tooltip>
      </TooltipProvider>
    );

    const portalsBefore = document.body.querySelectorAll(".ui-tooltip-surface");
    expect(portalsBefore).toHaveLength(1);
    const singletonNode = portalsBefore[0];

    const triggerA = screen.getByLabelText("Item A");
    const triggerB = screen.getByLabelText("Item B");

    fireEvent.mouseEnter(triggerA);
    act(() => {
      vi.advanceTimersByTime(DEFAULT_TOOLTIP_OPEN_DELAY_MS);
    });
    expect(screen.getByRole("tooltip")).toBe(singletonNode);
    expect(singletonNode).toHaveTextContent("First item");
    expect(singletonNode).not.toHaveClass("is-handoff");

    // Leave A and enter B within warm handoff window -> opens immediately without delay
    fireEvent.mouseLeave(triggerA);
    act(() => {
      vi.advanceTimersByTime(50);
    });
    fireEvent.mouseEnter(triggerB);

    expect(screen.getByRole("tooltip")).toBe(singletonNode);
    expect(singletonNode).toHaveTextContent("Second item");
    expect(singletonNode).toHaveClass("is-handoff");
    expect(document.body.querySelectorAll(".ui-tooltip-surface")).toHaveLength(1);

    // After warm window expires, entering A again requires the cold hover-intent delay
    fireEvent.mouseLeave(triggerB);
    act(() => {
      vi.advanceTimersByTime(DEFAULT_TOOLTIP_HANDOFF_WINDOW_MS + 50);
    });
    fireEvent.mouseEnter(triggerA);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(DEFAULT_TOOLTIP_OPEN_DELAY_MS);
    });
    expect(screen.getByRole("tooltip")).toHaveTextContent("First item");
  });

  it("omits tabIndex on wrapper when focusable=false so nested buttons do not double-stop", () => {
    render(
      <Tooltip content={<span>Spell info</span>} focusable={false}>
        <button type="button">Flash</button>
      </Tooltip>
    );

    const button = screen.getByRole("button", { name: "Flash" });
    expect(button.parentElement).not.toHaveAttribute("tabindex");

    fireEvent.focus(button);
    expect(screen.getByRole("tooltip")).toHaveTextContent("Spell info");

    fireEvent.scroll(window);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();

    fireEvent.focus(button);
    expect(screen.getByRole("tooltip")).toBeInTheDocument();
    fireEvent.blur(window);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("reads latest props on open after closed re-renders and syncs prop updates only while open", () => {
    const { rerender } = render(
      <TooltipProvider>
        <Tooltip content={<span>Initial</span>} tooltipTestId="tip-v1" ariaLabel="Dynamic tip">
          <span>Target</span>
        </Tooltip>
      </TooltipProvider>
    );

    rerender(
      <TooltipProvider>
        <Tooltip content={<span>Updated while closed</span>} tooltipTestId="tip-v2" ariaLabel="Dynamic tip">
          <span>Target</span>
        </Tooltip>
      </TooltipProvider>
    );

    const trigger = screen.getByLabelText("Dynamic tip");
    fireEvent.focus(trigger);
    expect(screen.getByTestId("tip-v2")).toHaveTextContent("Updated while closed");

    rerender(
      <TooltipProvider>
        <Tooltip content={<span>Live update</span>} tooltipTestId="tip-v3" ariaLabel="Dynamic tip">
          <span>Target</span>
        </Tooltip>
      </TooltipProvider>
    );
    expect(screen.getByTestId("tip-v3")).toHaveTextContent("Live update");

    fireEvent.blur(trigger);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });
});
