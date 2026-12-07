import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { FilterDropdown } from "../components/ui/FilterDropdown";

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
});
