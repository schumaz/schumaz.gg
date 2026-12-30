import { useEffect, useRef } from "react";

export interface UseDesktopShortcutsOptions {
  enabled: boolean;
  onSelectTabIndex: (index: number) => void;
  onFocusSearch: () => boolean;
  onBackToTierList: () => boolean;
}

function isBlockingModalOpen(): boolean {
  return typeof document !== "undefined" && Boolean(document.querySelector('[aria-modal="true"]'));
}

function isHiddenElement(node: Element): boolean {
  return Boolean(node.closest('[hidden], [aria-hidden="true"], .inactive-tab'));
}

function isEditableElement(node: EventTarget | null): boolean {
  if (!(node instanceof Element) || isHiddenElement(node)) return false;
  const tag = node.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
    return true;
  }
  return (
    (node as HTMLElement).isContentEditable ||
    Boolean(node.closest('[contenteditable="true"]'))
  );
}

function isSearchInputElement(node: EventTarget | null): boolean {
  return node instanceof Element && node.matches('input[data-search-input="true"]');
}

function isNonSearchEditable(node: EventTarget | null): boolean {
  return isEditableElement(node) && !isSearchInputElement(node);
}

/**
 * Registers desktop keyboard (`Ctrl+1..6`, `/` / `Ctrl+K`, `Alt+ArrowLeft`) and
 * mouse back button (`button === 3`) shortcuts while ignoring editable inputs
 * (except `Ctrl+1..6` in search inputs) and blocking modals.
 */
export function useDesktopShortcuts({
  enabled,
  onSelectTabIndex,
  onFocusSearch,
  onBackToTierList,
}: UseDesktopShortcutsOptions): void {
  const latestRef = useRef({
    enabled,
    onSelectTabIndex,
    onFocusSearch,
    onBackToTierList,
  });
  latestRef.current = {
    enabled,
    onSelectTabIndex,
    onFocusSearch,
    onBackToTierList,
  };

  useEffect(() => {
    if (typeof window === "undefined") return;

    const handleKeyDown = (event: KeyboardEvent) => {
      const current = latestRef.current;
      if (!current.enabled || event.defaultPrevented || event.isComposing) return;
      if (isBlockingModalOpen()) return;

      const isTabSwitchShortcut =
        event.ctrlKey &&
        !event.altKey &&
        !event.shiftKey &&
        !event.metaKey &&
        event.key >= "1" &&
        event.key <= "6";

      if (isTabSwitchShortcut) {
        if (isNonSearchEditable(event.target) || isNonSearchEditable(document.activeElement)) {
          return;
        }
        if (
          document.activeElement instanceof HTMLElement &&
          isSearchInputElement(document.activeElement)
        ) {
          document.activeElement.blur();
        }
        event.preventDefault();
        current.onSelectTabIndex(Number(event.key) - 1);
        return;
      }

      if (isEditableElement(event.target) || isEditableElement(document.activeElement)) return;

      if (event.ctrlKey && !event.altKey && !event.shiftKey && !event.metaKey) {
        if (event.key.toLowerCase() === "k") {
          event.preventDefault();
          current.onFocusSearch();
          return;
        }
      }

      const isAltGraph =
        typeof event.getModifierState === "function" && event.getModifierState("AltGraph");
      if (
        event.key === "/" &&
        !event.metaKey &&
        !event.shiftKey &&
        ((!event.ctrlKey && !event.altKey) || isAltGraph)
      ) {
        event.preventDefault();
        current.onFocusSearch();
        return;
      }

      if (
        event.altKey &&
        !event.ctrlKey &&
        !event.shiftKey &&
        !event.metaKey &&
        event.key === "ArrowLeft"
      ) {
        event.preventDefault();
        current.onBackToTierList();
      }
    };

    const handleMouseBackGuard = (event: MouseEvent) => {
      if (event.button !== 3) return;
      if (!latestRef.current.enabled || isBlockingModalOpen()) return;
      event.preventDefault();
    };

    const handleMouseUp = (event: MouseEvent) => {
      if (event.button !== 3) return;
      const current = latestRef.current;
      if (!current.enabled || isBlockingModalOpen()) return;
      event.preventDefault();
      if (
        current.onBackToTierList() &&
        document.activeElement instanceof HTMLElement &&
        isSearchInputElement(document.activeElement)
      ) {
        document.activeElement.blur();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("mousedown", handleMouseBackGuard);
    window.addEventListener("mouseup", handleMouseUp);
    window.addEventListener("auxclick", handleMouseBackGuard);

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("mousedown", handleMouseBackGuard);
      window.removeEventListener("mouseup", handleMouseUp);
      window.removeEventListener("auxclick", handleMouseBackGuard);
    };
  }, []);
}
