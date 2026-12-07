import { ReactNode } from "react";
import { computeTooltipPosition, TooltipPlacement } from "./tooltipPosition";

export const DEFAULT_TOOLTIP_OPEN_DELAY_MS = 135;
export const DEFAULT_TOOLTIP_HANDOFF_WINDOW_MS = 300;

export type TooltipContent = ReactNode | (() => ReactNode);

export interface TooltipEntry {
  id: string;
  triggerEl: HTMLElement;
  getContent: () => TooltipContent;
  preferredPlacement: TooltipPlacement;
  tooltipTestId?: string;
  onActiveChange: (active: boolean) => void;
}

export interface ActiveTooltipSnapshot {
  entry: TooltipEntry;
  isHandoff: boolean;
  version: number;
}

export interface TooltipStore {
  getSnapshot: () => ActiveTooltipSnapshot | null;
  subscribe: (listener: () => void) => () => void;
  setConfig: (openDelayMs: number, handoffWindowMs: number) => void;
  open: (entry: TooltipEntry, options?: { immediate?: boolean }) => void;
  refresh: (id: string, entry: TooltipEntry) => void;
  close: (id: string) => void;
  dismiss: () => void;
}

export const TOOLTIP_PLACEMENT_CLASSES = [
  "is-top",
  "is-bottom",
  "is-left",
  "is-right",
] as const;

export function createTooltipStore(
  initialOpenDelayMs = DEFAULT_TOOLTIP_OPEN_DELAY_MS,
  initialHandoffWindowMs = DEFAULT_TOOLTIP_HANDOFF_WINDOW_MS
): TooltipStore {
  let openDelayMs = initialOpenDelayMs;
  let handoffWindowMs = initialHandoffWindowMs;
  let active: ActiveTooltipSnapshot | null = null;
  let pendingEntry: TooltipEntry | null = null;
  let openTimer: ReturnType<typeof setTimeout> | null = null;
  let lastClosedAt = 0;
  let version = 0;
  const listeners = new Set<() => void>();

  const notify = () => {
    for (const listener of listeners) {
      listener();
    }
  };

  const clearPendingTimer = () => {
    if (openTimer !== null) {
      clearTimeout(openTimer);
      openTimer = null;
    }
    pendingEntry = null;
  };

  const activate = (entry: TooltipEntry, isHandoff: boolean) => {
    if (!entry.triggerEl.isConnected) return;
    const prev = active?.entry ?? null;
    if (prev && prev.id !== entry.id) {
      prev.onActiveChange(false);
    }
    version += 1;
    active = { entry, isHandoff, version };
    if (!prev || prev.id !== entry.id) {
      entry.onActiveChange(true);
    }
    notify();
  };

  return {
    getSnapshot: () => active,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    setConfig: (nextOpenDelayMs, nextHandoffWindowMs) => {
      openDelayMs = nextOpenDelayMs;
      handoffWindowMs = nextHandoffWindowMs;
    },
    open: (entry, options) => {
      clearPendingTimer();
      const immediate = options?.immediate === true;
      const now = Date.now();
      const isWarmHandoff =
        active !== null ||
        (lastClosedAt > 0 && now - lastClosedAt <= handoffWindowMs);

      if (active?.entry.id === entry.id) {
        version += 1;
        active = { entry, isHandoff: active.isHandoff, version };
        notify();
        return;
      }

      if (immediate || openDelayMs <= 0 || isWarmHandoff) {
        activate(entry, isWarmHandoff);
        return;
      }

      pendingEntry = entry;
      openTimer = setTimeout(() => {
        const target = pendingEntry;
        openTimer = null;
        pendingEntry = null;
        if (target) {
          activate(target, false);
        }
      }, openDelayMs);
    },
    refresh: (id, entry) => {
      if (active?.entry.id !== id) return;
      version += 1;
      active = { entry, isHandoff: active.isHandoff, version };
      notify();
    },
    close: (id) => {
      if (pendingEntry?.id === id) {
        clearPendingTimer();
      }
      if (active?.entry.id !== id) return;
      const closing = active.entry;
      active = null;
      lastClosedAt = Date.now();
      closing.onActiveChange(false);
      notify();
    },
    dismiss: () => {
      clearPendingTimer();
      lastClosedAt = 0;
      if (!active) return;
      const closing = active.entry;
      active = null;
      closing.onActiveChange(false);
      notify();
    },
  };
}

export function applyTooltipPosition(
  triggerEl: HTMLElement,
  tooltipEl: HTMLDivElement,
  preferredPlacement: TooltipPlacement,
  isHandoff: boolean
): void {
  if (typeof window === "undefined") return;
  const triggerRect = triggerEl.getBoundingClientRect();
  const tooltipRect = tooltipEl.getBoundingClientRect();
  const coords = computeTooltipPosition(
    triggerRect,
    { width: tooltipRect.width || 240, height: tooltipRect.height || 64 },
    { width: window.innerWidth, height: window.innerHeight },
    preferredPlacement
  );

  tooltipEl.style.top = `${Math.round(coords.top)}px`;
  tooltipEl.style.left = `${Math.round(coords.left)}px`;
  tooltipEl.style.setProperty("--tooltip-arrow-offset", `${Math.round(coords.arrowOffset)}px`);

  for (const cls of TOOLTIP_PLACEMENT_CLASSES) {
    tooltipEl.classList.remove(cls);
  }
  tooltipEl.classList.add(`is-${coords.placement}`);
  tooltipEl.classList.toggle("is-handoff", isHandoff);
  tooltipEl.classList.add("is-positioned");
}
