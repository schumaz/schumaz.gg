import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { useDesktopShortcuts } from "../useDesktopShortcuts";
import { SearchInput, focusActiveSearchInput } from "../../components/ui/SearchInput";

function ShortcutHarness({
  enabled = true,
  onSelectTabIndex = vi.fn(),
  onFocusSearch = vi.fn(() => true),
  onBackToTierList = vi.fn(() => true),
  showModal = false,
}: {
  enabled?: boolean;
  onSelectTabIndex?: (idx: number) => void;
  onFocusSearch?: () => boolean;
  onBackToTierList?: () => boolean;
  showModal?: boolean;
}) {
  useDesktopShortcuts({
    enabled,
    onSelectTabIndex,
    onFocusSearch,
    onBackToTierList,
  });

  return (
    <div>
      <div className="tab-content inactive-tab" aria-hidden="true">
        <SearchInput
          value=""
          onChange={vi.fn()}
          placeholder="Hidden search"
          ariaLabel="Hidden search"
        />
      </div>
      <div className="tab-content active-tab">
        <SearchInput
          value="ahri"
          onChange={vi.fn()}
          placeholder="Active search"
          ariaLabel="Active search"
        />
      </div>
      <textarea aria-label="Notes" />
      <div contentEditable={true} data-testid="editable-div" />
      {showModal && (
        <div role="dialog" aria-modal="true">
          Modal
        </div>
      )}
    </div>
  );
}

describe("useDesktopShortcuts & focusActiveSearchInput", () => {
  it("handles Ctrl+1..6, / and Ctrl+K, Alt+ArrowLeft, and Mouse Back (button 3)", () => {
    const onSelectTabIndex = vi.fn();
    const onFocusSearch = vi.fn(() => focusActiveSearchInput());
    const onBackToTierList = vi.fn(() => true);

    render(
      <ShortcutHarness
        onSelectTabIndex={onSelectTabIndex}
        onFocusSearch={onFocusSearch}
        onBackToTierList={onBackToTierList}
      />
    );

    for (let i = 1; i <= 6; i += 1) {
      fireEvent.keyDown(window, { key: String(i), ctrlKey: true });
    }
    expect(onSelectTabIndex.mock.calls.map((c) => c[0])).toEqual([0, 1, 2, 3, 4, 5]);

    fireEvent.keyDown(window, { key: "/" });
    expect(onFocusSearch).toHaveBeenCalledTimes(1);
    const activeInput = screen.getByLabelText("Active search") as HTMLInputElement;
    expect(document.activeElement).toBe(activeInput);
    expect(activeInput.selectionStart).toBe(0);
    expect(activeInput.selectionEnd).toBe(4);

    activeInput.blur();
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    expect(onFocusSearch).toHaveBeenCalledTimes(2);
    expect(document.activeElement).toBe(activeInput);

    activeInput.blur();
    fireEvent.keyDown(window, { key: "ArrowLeft", altKey: true });
    expect(onBackToTierList).toHaveBeenCalledTimes(1);

    fireEvent.mouseDown(window, { button: 3 });
    fireEvent.mouseUp(window, { button: 3 });
    fireEvent(window, new MouseEvent("auxclick", { button: 3, bubbles: true, cancelable: true }));
    expect(onBackToTierList).toHaveBeenCalledTimes(2);
  });

  it("allows Ctrl+1..6 while SearchInput is focused, blocks other editable shortcuts and modals", () => {
    const onSelectTabIndex = vi.fn();
    const onFocusSearch = vi.fn(() => true);
    const onBackToTierList = vi.fn(() => true);

    const { rerender } = render(
      <ShortcutHarness
        onSelectTabIndex={onSelectTabIndex}
        onFocusSearch={onFocusSearch}
        onBackToTierList={onBackToTierList}
      />
    );

    const activeInput = screen.getByLabelText("Active search");
    activeInput.focus();
    fireEvent.keyDown(activeInput, { key: "/" });
    fireEvent.keyDown(activeInput, { key: "k", ctrlKey: true });
    fireEvent.keyDown(activeInput, { key: "ArrowLeft", altKey: true });
    expect(onFocusSearch).not.toHaveBeenCalled();
    expect(onBackToTierList).not.toHaveBeenCalled();

    fireEvent.keyDown(activeInput, { key: "1", ctrlKey: true });
    expect(onSelectTabIndex).toHaveBeenCalledTimes(1);
    expect(onSelectTabIndex).toHaveBeenLastCalledWith(0);
    expect(document.activeElement).not.toBe(activeInput);

    const textarea = screen.getByLabelText("Notes");
    textarea.focus();
    fireEvent.keyDown(textarea, { key: "/" });
    fireEvent.keyDown(textarea, { key: "2", ctrlKey: true });

    expect(onSelectTabIndex).toHaveBeenCalledTimes(1);
    expect(onFocusSearch).not.toHaveBeenCalled();
    expect(onBackToTierList).not.toHaveBeenCalled();

    textarea.blur();
    rerender(
      <ShortcutHarness
        showModal={true}
        onSelectTabIndex={onSelectTabIndex}
        onFocusSearch={onFocusSearch}
        onBackToTierList={onBackToTierList}
      />
    );

    activeInput.focus();
    fireEvent.keyDown(activeInput, { key: "2", ctrlKey: true });
    fireEvent.keyDown(window, { key: "/" });
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    fireEvent.keyDown(window, { key: "ArrowLeft", altKey: true });
    fireEvent.mouseUp(window, { button: 3 });

    expect(onSelectTabIndex).toHaveBeenCalledTimes(1);
    expect(onFocusSearch).not.toHaveBeenCalled();
    expect(onBackToTierList).not.toHaveBeenCalled();
  });

  it("ignores shortcuts when disabled and skips inactive SearchInput tabs", () => {
    const onSelectTabIndex = vi.fn();
    const { container } = render(
      <div>
        <div className="tab-content inactive-tab" aria-hidden="true">
          <SearchInput value="" onChange={vi.fn()} placeholder="Hidden" ariaLabel="Hidden" />
        </div>
        <div className="tab-content active-tab">
          <span>No search here</span>
        </div>
      </div>
    );

    expect(focusActiveSearchInput(container)).toBe(false);

    render(<ShortcutHarness enabled={false} onSelectTabIndex={onSelectTabIndex} />);
    fireEvent.keyDown(window, { key: "3", ctrlKey: true });
    expect(onSelectTabIndex).not.toHaveBeenCalled();
  });

  it("targets only the visible keep-alive subpanel SearchInput, ignores hidden focused inputs, and blurs search on Mouse Back", () => {
    const onFocusSearch = vi.fn(() => focusActiveSearchInput());
    const onBackToTierList = vi.fn(() => true);

    function KeepAliveSubTabHarness() {
      useDesktopShortcuts({
        enabled: true,
        onSelectTabIndex: vi.fn(),
        onFocusSearch,
        onBackToTierList,
      });
      return (
        <div className="tab-content active-tab">
          <div className="profile-subtab-stage" hidden aria-hidden="true">
            <SearchInput value="" onChange={vi.fn()} placeholder="Hidden subtab" ariaLabel="Hidden subtab" />
          </div>
          <div className="profile-subtab-stage">
            <SearchInput value="zed" onChange={vi.fn()} placeholder="Visible subtab" ariaLabel="Visible subtab" />
          </div>
        </div>
      );
    }

    render(<KeepAliveSubTabHarness />);
    const hiddenInput = screen.getByLabelText("Hidden subtab") as HTMLInputElement;
    const visibleInput = screen.getByLabelText("Visible subtab") as HTMLInputElement;

    // Stale focus inside a hidden keep-alive subpanel must not block `/` from focusing the visible subpanel input
    hiddenInput.focus();
    fireEvent.keyDown(window, { key: "/" });
    expect(onFocusSearch).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(visibleInput);

    // Mouse Back blurs the active search input when navigation back succeeds
    fireEvent.mouseUp(window, { button: 3 });
    expect(onBackToTierList).toHaveBeenCalledTimes(1);
    expect(document.activeElement).not.toBe(visibleInput);
  });
});
