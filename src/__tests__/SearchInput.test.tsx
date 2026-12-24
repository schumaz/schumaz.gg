import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { SearchInput } from "../components/ui/SearchInput";

function ControlledSearchInput({ initialValue = "" }: { initialValue?: string }) {
  const [value, setValue] = useState(initialValue);
  return (
    <SearchInput
      value={value}
      onChange={setValue}
      placeholder="Buscar campeão"
      ariaLabel="Buscar campeão"
      testId="search-input-wrap"
    />
  );
}

describe("SearchInput", () => {
  it("clears text on first Escape while keeping focus, then blurs on Escape when already empty", () => {
    render(<ControlledSearchInput initialValue="Ahri" />);

    const input = screen.getByLabelText("Buscar campeão") as HTMLInputElement;
    input.focus();
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe("Ahri");

    // First Escape clears text and keeps focus on the input
    fireEvent.keyDown(input, { key: "Escape" });
    expect(input.value).toBe("");
    expect(document.activeElement).toBe(input);

    // Second Escape (now empty) blurs the input
    fireEvent.keyDown(input, { key: "Escape" });
    expect(document.activeElement).not.toBe(input);
  });

  it("does not invoke onChange when Escape is pressed on an already empty input, and stops propagation", () => {
    const onChange = vi.fn();
    const onParentKeyDown = vi.fn();

    render(
      <div onKeyDown={onParentKeyDown}>
        <SearchInput
          value=""
          onChange={onChange}
          placeholder="Buscar campeão"
          ariaLabel="Buscar campeão"
        />
      </div>
    );

    const input = screen.getByLabelText("Buscar campeão") as HTMLInputElement;
    input.focus();
    expect(document.activeElement).toBe(input);

    const allowed = fireEvent.keyDown(input, { key: "Escape" });
    expect(allowed).toBe(false);
    expect(onChange).not.toHaveBeenCalled();
    expect(onParentKeyDown).not.toHaveBeenCalled();
    expect(document.activeElement).not.toBe(input);
  });

  it("ignores Escape while IME composition is active", () => {
    const onChange = vi.fn();

    render(
      <SearchInput
        value="あ"
        onChange={onChange}
        placeholder="Buscar campeão"
        ariaLabel="Buscar campeão"
      />
    );

    const input = screen.getByLabelText("Buscar campeão") as HTMLInputElement;
    input.focus();

    fireEvent.keyDown(input, { key: "Escape", isComposing: true });
    expect(onChange).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(input);
  });

  it("ignores Escape when the event is already defaultPrevented", () => {
    const onChange = vi.fn();
    render(
      <SearchInput
        value="Ahri"
        onChange={onChange}
        placeholder="Buscar campeão"
        ariaLabel="Buscar campeão"
      />
    );
    const input = screen.getByLabelText("Buscar campeão") as HTMLInputElement;
    input.focus();
    const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    event.preventDefault();
    input.dispatchEvent(event);
    expect(onChange).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(input);
  });
});
