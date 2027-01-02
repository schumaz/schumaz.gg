export interface UiHardeningOptions {
  isDev?: boolean;
}

const BLOCKED_FUNCTION_KEYS = new Set(["F3", "F5", "F7", "F12"]);
const BLOCKED_PRIMARY_KEYS = new Set(["r", "u", "s", "p", "f", "g", "h", "j"]);
const BLOCKED_PRIMARY_SHIFT_KEYS = new Set(["r", "i", "j", "c", "g", "p"]);
const BLOCKED_ZOOM_KEYS = new Set(["=", "+", "-", "_", "0"]);
const BLOCKED_ZOOM_CODES = new Set(["NumpadAdd", "NumpadSubtract", "Numpad0"]);

function shouldBlockBrowserShortcut(event: KeyboardEvent): boolean {
  if (BLOCKED_FUNCTION_KEYS.has(event.key)) {
    return true;
  }

  if (
    event.altKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.shiftKey &&
    event.key === "ArrowRight"
  ) {
    return true;
  }

  const isAltGraph =
    typeof event.getModifierState === "function" && event.getModifierState("AltGraph");
  const hasPrimary = (event.ctrlKey || event.metaKey) && !event.altKey && !isAltGraph;
  if (!hasPrimary) {
    return false;
  }

  if (BLOCKED_ZOOM_KEYS.has(event.key) || BLOCKED_ZOOM_CODES.has(event.code)) {
    return true;
  }

  const lowerKey = event.key.toLowerCase();
  if (event.shiftKey) {
    return BLOCKED_PRIMARY_SHIFT_KEYS.has(lowerKey);
  }

  return BLOCKED_PRIMARY_KEYS.has(lowerKey);
}

/**
 * Installs desktop defense-in-depth listeners outside the React render cycle to suppress
 * browser context menus, browser-only keyboard shortcuts, drag/drop navigation, middle-click
 * auto-scroll / forward mouse navigation, and Ctrl+wheel zoom.
 *
 * Returns an idempotent cleanup function that removes all registered listeners.
 */
export function installUiHardening(options: UiHardeningOptions = {}): () => void {
  if (typeof window === "undefined") {
    return () => {};
  }

  const isDev = options.isDev ?? Boolean(import.meta.env?.DEV);

  const handleContextMenu = (event: Event) => {
    event.preventDefault();
  };

  const handleKeyDown = (event: KeyboardEvent) => {
    if (shouldBlockBrowserShortcut(event)) {
      event.preventDefault();
    }
  };

  const handleDragStart = (event: Event) => {
    event.preventDefault();
  };

  const handleDragOver = (event: Event) => {
    event.preventDefault();
    const dragEvent = event as DragEvent;
    if (dragEvent.dataTransfer) {
      dragEvent.dataTransfer.dropEffect = "none";
    }
  };

  const handleDrop = (event: Event) => {
    event.preventDefault();
  };

  const handleMouseNavigationGuard = (event: MouseEvent) => {
    // Block middle-click auto-scroll (1) and browser forward (4); preserve back (3).
    if (event.button === 1 || event.button === 4) {
      event.preventDefault();
    }
  };

  const handleWheel = (event: WheelEvent) => {
    if (event.ctrlKey) {
      event.preventDefault();
    }
  };

  if (!isDev) {
    window.addEventListener("contextmenu", handleContextMenu, { capture: true });
    window.addEventListener("keydown", handleKeyDown, { capture: true });
  }
  window.addEventListener("dragstart", handleDragStart, { capture: true });
  window.addEventListener("dragover", handleDragOver, { capture: true });
  window.addEventListener("drop", handleDrop, { capture: true });
  window.addEventListener("mousedown", handleMouseNavigationGuard, { capture: true });
  window.addEventListener("auxclick", handleMouseNavigationGuard, { capture: true });
  window.addEventListener("wheel", handleWheel, { passive: false, capture: true });

  let cleaned = false;
  return () => {
    if (cleaned) return;
    cleaned = true;
    if (!isDev) {
      window.removeEventListener("contextmenu", handleContextMenu, { capture: true });
      window.removeEventListener("keydown", handleKeyDown, { capture: true });
    }
    window.removeEventListener("dragstart", handleDragStart, { capture: true });
    window.removeEventListener("dragover", handleDragOver, { capture: true });
    window.removeEventListener("drop", handleDrop, { capture: true });
    window.removeEventListener("mousedown", handleMouseNavigationGuard, { capture: true });
    window.removeEventListener("auxclick", handleMouseNavigationGuard, { capture: true });
    window.removeEventListener("wheel", handleWheel, { capture: true });
  };
}
