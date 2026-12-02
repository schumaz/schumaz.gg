import { type RefObject, useEffect, useRef } from "react";

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(", ");

/**
 * Collects keyboard-focusable descendants within `container` without relying on layout boxes,
 * keeping behavior deterministic across both Chromium WebView2 and jsdom test environments.
 */
export function getFocusableElements(container: HTMLElement): HTMLElement[] {
  const nodes = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
  return nodes.filter((el) => {
    if (el.hasAttribute("disabled") || el.getAttribute("aria-disabled") === "true") {
      return false;
    }
    if (el.getAttribute("tabindex") === "-1") {
      return false;
    }
    let current: HTMLElement | null = el;
    while (current && current !== container) {
      if (current.hasAttribute("hidden") || current.getAttribute("aria-hidden") === "true") {
        return false;
      }
      current = current.parentElement;
    }
    return true;
  });
}

export interface UseModalFocusTrapOptions {
  active?: boolean;
  initialFocusRef?: RefObject<HTMLElement | null>;
  focusTriggerKey?: unknown;
  restoreFocus?: boolean;
}

/**
 * Traps keyboard Tab navigation inside a modal dialog, moves focus in on activation or view
 * transitions, and restores prior focus when dismissed unless the trigger lives in a hidden tab.
 */
export function useModalFocusTrap(
  containerRef: RefObject<HTMLElement | null>,
  {
    active = true,
    initialFocusRef,
    focusTriggerKey,
    restoreFocus = true,
  }: UseModalFocusTrapOptions = {}
): void {
  const lastTriggerKeyRef = useRef<unknown>(focusTriggerKey);

  useEffect(() => {
    if (!active) return;

    const previousActiveElement =
      typeof document !== "undefined" ? (document.activeElement as HTMLElement | null) : null;

    return () => {
      if (
        restoreFocus &&
        previousActiveElement &&
        previousActiveElement.isConnected &&
        !previousActiveElement.hasAttribute("disabled") &&
        !previousActiveElement.closest("[aria-hidden='true'], .inactive-tab")
      ) {
        previousActiveElement.focus({ preventScroll: true });
      }
    };
  }, [active, restoreFocus]);

  useEffect(() => {
    if (!active) return;
    const container = containerRef.current;
    if (!container) return;

    const triggerChanged = !Object.is(lastTriggerKeyRef.current, focusTriggerKey);
    lastTriggerKeyRef.current = focusTriggerKey;

    const currentActive = document.activeElement as HTMLElement | null;
    const alreadyInside = currentActive !== null && container.contains(currentActive);

    if (!alreadyInside || triggerChanged) {
      const preferred = initialFocusRef?.current;
      const target =
        preferred && container.contains(preferred) && !preferred.hasAttribute("disabled")
          ? preferred
          : (getFocusableElements(container)[0] ?? container);
      target.focus({ preventScroll: true });
    }
  }, [active, containerRef, initialFocusRef, focusTriggerKey]);

  useEffect(() => {
    if (!active) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Tab" || event.defaultPrevented) return;
      const container = containerRef.current;
      if (!container) return;

      const focusables = getFocusableElements(container);
      if (focusables.length === 0) {
        event.preventDefault();
        container.focus({ preventScroll: true });
        return;
      }

      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const activeEl = document.activeElement as HTMLElement | null;

      if (!activeEl || !container.contains(activeEl)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus({ preventScroll: true });
        return;
      }

      if (event.shiftKey) {
        if (activeEl === first || activeEl === container) {
          event.preventDefault();
          last.focus({ preventScroll: true });
        }
      } else if (activeEl === last) {
        event.preventDefault();
        first.focus({ preventScroll: true });
      }
    };

    const handleFocusIn = (event: FocusEvent) => {
      const container = containerRef.current;
      const target = event.target as HTMLElement | null;
      if (!container || !target) return;
      if (container.contains(target)) return;
      // Preserve mouse interaction with borderless StatusDock window controls.
      if (target.closest(".window-controls")) return;

      const nextFocus = getFocusableElements(container)[0] ?? container;
      nextFocus.focus({ preventScroll: true });
    };

    window.addEventListener("keydown", handleKeyDown);
    document.addEventListener("focusin", handleFocusIn);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("focusin", handleFocusIn);
    };
  }, [active, containerRef]);
}
