import { useRef, useState } from "react";
import { describe, it, expect } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { useModalFocusTrap } from "../useModalFocusTrap";

function FocusTrapHarness() {
  const [open, setOpen] = useState(false);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  useModalFocusTrap(dialogRef, { active: open });

  return (
    <div>
      <div className="window-controls">
        <button type="button" data-testid="window-ctrl-btn">
          Min
        </button>
      </div>
      <button type="button" data-testid="outside-btn">
        Outside
      </button>
      <button type="button" data-testid="open-btn" onClick={() => setOpen(true)}>
        Open
      </button>
      {open && (
        <div ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" data-testid="trap-dialog">
          <button type="button" data-testid="first-btn">
            First
          </button>
          <button type="button" data-testid="last-btn" onClick={() => setOpen(false)}>
            Close
          </button>
        </div>
      )}
    </div>
  );
}

describe("useModalFocusTrap", () => {
  it("traps Tab/Shift+Tab and focusin inside modal while preserving StatusDock window controls", () => {
    render(<FocusTrapHarness />);
    const openBtn = screen.getByTestId("open-btn");
    openBtn.focus();
    fireEvent.click(openBtn);

    const firstBtn = screen.getByTestId("first-btn");
    const lastBtn = screen.getByTestId("last-btn");
    expect(firstBtn).toHaveFocus();

    fireEvent.keyDown(lastBtn, { key: "Tab" });
    expect(firstBtn).toHaveFocus();
    fireEvent.keyDown(firstBtn, { key: "Tab", shiftKey: true });
    expect(lastBtn).toHaveFocus();

    fireEvent.focusIn(screen.getByTestId("outside-btn"));
    expect(firstBtn).toHaveFocus();

    const winBtn = screen.getByTestId("window-ctrl-btn");
    winBtn.focus();
    expect(winBtn).toHaveFocus();

    fireEvent.click(lastBtn);
    expect(openBtn).toHaveFocus();
  });
});
