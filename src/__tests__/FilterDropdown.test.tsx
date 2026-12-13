import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { FilterDropdown } from "../components/ui/FilterDropdown";
import { computeAnchoredPopoverPosition } from "../components/ui/useAnchoredPopover";

const SAMPLE_OPTIONS = [
  { value: "opt-1", label: "Option 1" },
  { value: "opt-2", label: "Option 2" },
  { value: "opt-3", label: "Option 3" },
  { value: "opt-4", label: "Option 4" },
];

describe("FilterDropdown scrollIntoView isolation", () => {
  it("skips scrollIntoView on pointer hover and only invokes it on open and keyboard navigation", () => {
    const scrollSpy = vi.fn();
    const originalScrollIntoView = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scrollSpy;

    try {
      render(
        <div>
          <span id="test-dd-label">Tier</span>
          <FilterDropdown
            id="test-dd"
            labelId="test-dd-label"
            testId="test-dd-trigger"
            value="opt-1"
            options={SAMPLE_OPTIONS}
            onChange={vi.fn()}
          />
        </div>
      );

      const trigger = screen.getByTestId("test-dd-trigger");
      fireEvent.click(trigger);

      // Opening scrolls the initially selected item once
      expect(scrollSpy).toHaveBeenCalledTimes(1);
      scrollSpy.mockClear();

      // Pointer hover highlights without triggering layout reflow via scrollIntoView
      const option2 = screen.getByRole("option", { name: "Option 2" });
      const option3 = screen.getByRole("option", { name: "Option 3" });
      fireEvent.mouseEnter(option2);
      expect(option2).toHaveAttribute("data-highlighted", "true");
      fireEvent.mouseEnter(option3);
      expect(option3).toHaveAttribute("data-highlighted", "true");
      expect(scrollSpy).not.toHaveBeenCalled();

      // Keyboard navigation still calls scrollIntoView
      fireEvent.keyDown(trigger, { key: "ArrowDown" });
      expect(scrollSpy).toHaveBeenCalledTimes(1);
      expect(screen.getByRole("option", { name: "Option 4" })).toHaveAttribute(
        "data-highlighted",
        "true"
      );

      scrollSpy.mockClear();
      fireEvent.keyDown(trigger, { key: "Home" });
      expect(scrollSpy).toHaveBeenCalledTimes(1);
      expect(screen.getByRole("option", { name: "Option 1" })).toHaveAttribute(
        "data-highlighted",
        "true"
      );

      scrollSpy.mockClear();
      fireEvent.keyDown(trigger, { key: "End" });
      expect(scrollSpy).toHaveBeenCalledTimes(1);
      expect(screen.getByRole("option", { name: "Option 4" })).toHaveAttribute(
        "data-highlighted",
        "true"
      );

      scrollSpy.mockClear();
      fireEvent.keyDown(trigger, { key: "ArrowUp" });
      expect(scrollSpy).toHaveBeenCalledTimes(1);
      expect(option3).toHaveAttribute("data-highlighted", "true");

      // Re-entering already highlighted option via pointer must not call scrollIntoView
      scrollSpy.mockClear();
      fireEvent.mouseEnter(option3);
      expect(scrollSpy).not.toHaveBeenCalled();
    } finally {
      Element.prototype.scrollIntoView = originalScrollIntoView;
    }
  });

  it("commits selection on click without scrollIntoView, closes menu, and supports closed-mode keyboard selection", () => {
    const scrollSpy = vi.fn();
    const originalScrollIntoView = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scrollSpy;
    const onChange = vi.fn();

    try {
      render(
        <div>
          <span id="test-dd2-label">Lane</span>
          <FilterDropdown
            id="test-dd2"
            labelId="test-dd2-label"
            testId="test-dd2-trigger"
            value="opt-1"
            options={[
              { value: "opt-1", label: "Alpha" },
              { value: "opt-2", label: "Bravo" },
              { value: "opt-3", label: "Charlie" },
            ]}
            onChange={onChange}
          />
        </div>
      );

      const trigger = screen.getByTestId("test-dd2-trigger");
      fireEvent.click(trigger);
      scrollSpy.mockClear();

      const bravo = screen.getByRole("option", { name: "Bravo" });
      fireEvent.mouseEnter(bravo);
      fireEvent.click(bravo);

      expect(onChange).toHaveBeenCalledWith("opt-2");
      expect(scrollSpy).not.toHaveBeenCalled();
      expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
      expect(document.activeElement).toBe(trigger);

      // Typeahead while closed selects matching option without opening or scrolling
      fireEvent.keyDown(trigger, { key: "c" });
      expect(onChange).toHaveBeenCalledWith("opt-3");
      expect(scrollSpy).not.toHaveBeenCalled();
    } finally {
      Element.prototype.scrollIntoView = originalScrollIntoView;
    }
  });

  it("portals FilterDropdownMenu to document.body, clamps within 840x600 viewport, and handles outside click and Escape", () => {
    const originalInnerWidth = window.innerWidth;
    const originalInnerHeight = window.innerHeight;
    Object.defineProperty(window, "innerWidth", { value: 840, configurable: true });
    Object.defineProperty(window, "innerHeight", { value: 600, configurable: true });

    try {
      const { container } = render(
        <div>
          <button type="button" data-testid="outside-btn">
            Outside
          </button>
          <span id="test-dd3-label">Patch</span>
          <FilterDropdown
            id="test-dd3"
            labelId="test-dd3-label"
            testId="test-dd3-trigger"
            value="opt-1"
            options={SAMPLE_OPTIONS}
            onChange={vi.fn()}
          />
        </div>
      );

      const trigger = screen.getByTestId("test-dd3-trigger");
      vi.spyOn(trigger, "getBoundingClientRect").mockReturnValue({
        top: 120,
        left: 710,
        right: 810,
        bottom: 152,
        width: 100,
        height: 32,
        x: 710,
        y: 120,
        toJSON: () => ({}),
      });

      fireEvent.click(trigger);

      const listbox = screen.getByRole("listbox");
      expect(container.contains(listbox)).toBe(false);
      expect(document.body.contains(listbox)).toBe(true);
      expect(listbox).toHaveClass("is-positioned");
      // preferredWidth=220 clamps right edge inside 840px viewport: 840 - 220 - 16 = 604
      expect(listbox.style.left).toBe("604px");
      expect(listbox.style.top).toBe("157px");
      expect(listbox.style.minWidth).toBe("100px");

      // Mousedown inside portaled menu must not close it
      fireEvent.mouseDown(listbox);
      expect(screen.getByRole("listbox")).toBeInTheDocument();

      // Escape closes and returns focus to trigger
      fireEvent.keyDown(document, { key: "Escape" });
      expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
      expect(document.activeElement).toBe(trigger);

      // Outside mousedown closes
      fireEvent.click(trigger);
      expect(screen.getByRole("listbox")).toBeInTheDocument();
      fireEvent.mouseDown(screen.getByTestId("outside-btn"));
      expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    } finally {
      Object.defineProperty(window, "innerWidth", { value: originalInnerWidth, configurable: true });
      Object.defineProperty(window, "innerHeight", { value: originalInnerHeight, configurable: true });
      vi.restoreAllMocks();
    }
  });

  it("aligns left by default for dropdowns and flips above when bottom space is insufficient", () => {
    const pos = computeAnchoredPopoverPosition(
      { top: 520, left: 40, right: 160, bottom: 552, width: 120, height: 32 },
      { width: 180, height: 200 },
      { width: 840, height: 600 },
      { preferredWidth: 220, gap: 5, align: "left" }
    );
    expect(pos.left).toBe(40);
    expect(pos.top).toBe(520 - 5 - 200);
  });
});
