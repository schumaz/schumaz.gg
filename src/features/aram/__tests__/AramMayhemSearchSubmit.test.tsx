import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { ControlledMayhemAramTab } from "./aramTestHarnesses";

describe("MIN-03.1 — ARAM Mayhem search Enter quick-open", () => {
  it("selects the first visible champion on Enter while respecting IME composition and empty results", () => {
    const onSelectChampion = vi.fn();
    render(<ControlledMayhemAramTab onSelectChampion={onSelectChampion} />);

    const searchInput = screen.getByLabelText("Buscar campeão no ARAM Mayhem");

    // Empty query selects the first listed champion (Twisted Fate)
    fireEvent.keyDown(searchInput, { key: "Enter" });
    expect(onSelectChampion).toHaveBeenLastCalledWith("twistedfate");

    // IME composition ignores Enter
    fireEvent.change(searchInput, { target: { value: "ahri" } });
    fireEvent.keyDown(searchInput, { key: "Enter", isComposing: true });
    expect(onSelectChampion).toHaveBeenCalledTimes(1);

    // Filtered query selects the first matching champion
    fireEvent.keyDown(searchInput, { key: "Enter" });
    expect(onSelectChampion).toHaveBeenLastCalledWith("ahri");
    expect(onSelectChampion).toHaveBeenCalledTimes(2);

    // No-match query is a no-op
    fireEvent.change(searchInput, { target: { value: "zzzzz" } });
    fireEvent.keyDown(searchInput, { key: "Enter" });
    expect(onSelectChampion).toHaveBeenCalledTimes(2);
  });
});
