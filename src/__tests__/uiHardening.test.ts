// @ts-expect-error type error without @types/node package
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { installUiHardening } from "../utils/uiHardening";

function dispatchKeyDown(init: KeyboardEventInit, target: EventTarget = document.body): KeyboardEvent {
  const event = new KeyboardEvent("keydown", {
    bubbles: true,
    cancelable: true,
    ...init,
  });
  target.dispatchEvent(event);
  return event;
}

function dispatchMouse(
  type: "mousedown" | "auxclick",
  button: number,
  target: EventTarget = document.body,
): MouseEvent {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    button,
  });
  target.dispatchEvent(event);
  return event;
}

describe("installUiHardening", () => {
  let cleanup: (() => void) | null = null;

  afterEach(() => {
    cleanup?.();
    cleanup = null;
    document.body.innerHTML = "";
  });

  it("blocks contextmenu on 100% of UI (including editable fields) in production and allows it in dev", () => {
    const input = document.createElement("input");
    const textarea = document.createElement("textarea");
    const editable = document.createElement("div");
    editable.setAttribute("contenteditable", "true");
    const plain = document.createElement("div");
    document.body.append(input, textarea, editable, plain);

    cleanup = installUiHardening({ isDev: false });
    for (const el of [input, textarea, editable, plain]) {
      const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
      el.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
    }

    cleanup();
    cleanup = installUiHardening({ isDev: true });
    for (const el of [input, textarea, editable, plain]) {
      const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
      el.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
    }
  });

  it("blocks browser shortcuts in production and leaves them free in dev", () => {
    const blockedCases: KeyboardEventInit[] = [
      { key: "F3" },
      { key: "F5" },
      { key: "F7" },
      { key: "F12" },
      { key: "r", ctrlKey: true },
      { key: "R", ctrlKey: true },
      { key: "R", ctrlKey: true, shiftKey: true },
      { key: "I", ctrlKey: true, shiftKey: true },
      { key: "J", ctrlKey: true, shiftKey: true },
      { key: "C", ctrlKey: true, shiftKey: true },
      { key: "u", ctrlKey: true },
      { key: "s", ctrlKey: true },
      { key: "p", ctrlKey: true },
      { key: "f", ctrlKey: true },
      { key: "g", ctrlKey: true },
      { key: "G", ctrlKey: true, shiftKey: true },
      { key: "P", ctrlKey: true, shiftKey: true },
      { key: "h", ctrlKey: true },
      { key: "j", ctrlKey: true },
      { key: "r", metaKey: true },
      { key: "P", metaKey: true, shiftKey: true },
      { key: "ArrowRight", altKey: true },
      { key: "=", ctrlKey: true },
      { key: "+", ctrlKey: true, shiftKey: true },
      { key: "-", ctrlKey: true },
      { key: "_", ctrlKey: true, shiftKey: true },
      { key: "0", ctrlKey: true },
      { key: "+", code: "NumpadAdd", ctrlKey: true },
      { key: "-", code: "NumpadSubtract", ctrlKey: true },
      { key: "0", code: "Numpad0", ctrlKey: true },
      { key: "0", code: "Numpad0", metaKey: true },
    ];

    cleanup = installUiHardening({ isDev: false });
    for (const init of blockedCases) {
      expect(dispatchKeyDown(init).defaultPrevented, JSON.stringify(init)).toBe(true);
    }

    cleanup();
    cleanup = installUiHardening({ isDev: true });
    for (const init of blockedCases) {
      expect(dispatchKeyDown(init).defaultPrevented, `dev:${JSON.stringify(init)}`).toBe(false);
    }
  });

  it("preserves official app shortcuts and standard editing keys in production", () => {
    const allowedCases: KeyboardEventInit[] = [
      { key: "ArrowLeft", altKey: true },
      { key: "1", ctrlKey: true },
      { key: "2", ctrlKey: true },
      { key: "3", ctrlKey: true },
      { key: "4", ctrlKey: true },
      { key: "5", ctrlKey: true },
      { key: "6", ctrlKey: true },
      { key: "k", ctrlKey: true },
      { key: "/" },
      { key: "Enter" },
      { key: "Escape" },
      { key: "ArrowLeft" },
      { key: "ArrowRight" },
      { key: "ArrowUp" },
      { key: "ArrowDown" },
      { key: "c", ctrlKey: true },
      { key: "v", ctrlKey: true },
      { key: "x", ctrlKey: true },
      { key: "a", ctrlKey: true },
      { key: "z", ctrlKey: true },
      { key: "Z", ctrlKey: true, shiftKey: true },
    ];

    cleanup = installUiHardening({ isDev: false });
    for (const init of allowedCases) {
      expect(dispatchKeyDown(init).defaultPrevented, JSON.stringify(init)).toBe(false);
    }

    // AltGraph (e.g. PT-BR ABNT2 Ctrl+Alt key combos) must never be blocked as browser shortcuts
    const altGraphEvent = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      key: "f",
      ctrlKey: true,
      modifierAltGraph: true,
    });
    document.body.dispatchEvent(altGraphEvent);
    expect(altGraphEvent.defaultPrevented).toBe(false);
  });

  it("blocks dragstart, dragover (setting dropEffect to none), and drop", () => {
    cleanup = installUiHardening({ isDev: false });

    const dragStart = new Event("dragstart", { bubbles: true, cancelable: true });
    document.body.dispatchEvent(dragStart);
    expect(dragStart.defaultPrevented).toBe(true);

    const dragOver = new Event("dragover", { bubbles: true, cancelable: true });
    const dataTransfer = { dropEffect: "copy" };
    Object.defineProperty(dragOver, "dataTransfer", { value: dataTransfer });
    document.body.dispatchEvent(dragOver);
    expect(dragOver.defaultPrevented).toBe(true);
    expect(dataTransfer.dropEffect).toBe("none");

    const dragOverNoTransfer = new Event("dragover", { bubbles: true, cancelable: true });
    document.body.dispatchEvent(dragOverNoTransfer);
    expect(dragOverNoTransfer.defaultPrevented).toBe(true);

    const drop = new Event("drop", { bubbles: true, cancelable: true });
    document.body.dispatchEvent(drop);
    expect(drop.defaultPrevented).toBe(true);
  });

  it("blocks middle-click (1) and forward (4) on mousedown/auxclick while preserving back (3)", () => {
    cleanup = installUiHardening({ isDev: false });

    for (const type of ["mousedown", "auxclick"] as const) {
      expect(dispatchMouse(type, 1).defaultPrevented, `${type}:1`).toBe(true);
      expect(dispatchMouse(type, 4).defaultPrevented, `${type}:4`).toBe(true);
      expect(dispatchMouse(type, 3).defaultPrevented, `${type}:3`).toBe(false);
      expect(dispatchMouse(type, 0).defaultPrevented, `${type}:0`).toBe(false);
      expect(dispatchMouse(type, 2).defaultPrevented, `${type}:2`).toBe(false);
    }
  });

  it("blocks ctrl+wheel zoom while preserving regular scrolling", () => {
    cleanup = installUiHardening({ isDev: false });

    const ctrlWheel = new WheelEvent("wheel", { bubbles: true, cancelable: true, ctrlKey: true });
    document.body.dispatchEvent(ctrlWheel);
    expect(ctrlWheel.defaultPrevented).toBe(true);

    const normalWheel = new WheelEvent("wheel", { bubbles: true, cancelable: true, ctrlKey: false });
    document.body.dispatchEvent(normalWheel);
    expect(normalWheel.defaultPrevented).toBe(false);
  });

  it("returns an idempotent cleanup function that removes all listeners", () => {
    cleanup = installUiHardening({ isDev: false });
    cleanup();
    cleanup();
    cleanup = null;

    const ctx = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    document.body.dispatchEvent(ctx);
    expect(ctx.defaultPrevented).toBe(false);

    expect(dispatchKeyDown({ key: "F12" }).defaultPrevented).toBe(false);
    expect(dispatchMouse("mousedown", 1).defaultPrevented).toBe(false);

    const wheel = new WheelEvent("wheel", { bubbles: true, cancelable: true, ctrlKey: true });
    document.body.dispatchEvent(wheel);
    expect(wheel.defaultPrevented).toBe(false);

    const drop = new Event("drop", { bubbles: true, cancelable: true });
    document.body.dispatchEvent(drop);
    expect(drop.defaultPrevented).toBe(false);
  });

  it("enforces shell selection, drag, callout, and overscroll hardening in tokens-shell.css", () => {
    const tokensCss = readFileSync("src/styles/tokens-shell.css", "utf8") as string;
    expect(tokensCss).toMatch(/html,\s*body,\s*#root\s*\{[^}]*-webkit-touch-callout:\s*none;/);
    expect(tokensCss).toMatch(/html,\s*body,\s*#root\s*\{[^}]*overscroll-behavior:\s*none;/);
    expect(tokensCss).toMatch(/html,\s*body,\s*#root\s*\{[^}]*user-select:\s*none;/);
    expect(tokensCss).toMatch(/a,\s*img,\s*svg\s*\{[^}]*-webkit-user-drag:\s*none;/);
    expect(tokensCss).toMatch(
      /input,\s*textarea,\s*\[contenteditable="true"\]\s*\{[^}]*user-select:\s*text;[^}]*-webkit-user-select:\s*text;/,
    );
  });
});
