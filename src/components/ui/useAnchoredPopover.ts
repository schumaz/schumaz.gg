import {
  CSSProperties,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  computeAnchoredPopoverPosition,
  DEFAULT_POPOVER_FALLBACK_HEIGHT,
  DEFAULT_POPOVER_GAP,
  DEFAULT_POPOVER_PADDING,
  isTriggerUnavailable,
  PopoverCoords,
  PopoverPositionOptions,
  PopoverRect,
  PopoverViewport,
} from "./anchoredPopoverPosition";

export { computeAnchoredPopoverPosition };
export type { PopoverCoords, PopoverPositionOptions, PopoverRect, PopoverViewport };

interface UseAnchoredPopoverOptions extends PopoverPositionOptions {
  resetKey?: string | number;
  matchTriggerMinWidth?: boolean;
}

function resolveDockBottomInset(padding: number, viewportHeight: number, explicit?: number): number {
  if (typeof explicit === "number") return Math.max(padding, explicit);
  if (typeof document === "undefined") return padding;
  const dock = document.querySelector<HTMLElement>(".floating-dock");
  if (!dock) return padding;
  const rect = dock.getBoundingClientRect();
  if (rect.height <= 0 || rect.top >= viewportHeight) return padding;
  const clearance = Math.ceil(viewportHeight - rect.top + DEFAULT_POPOVER_GAP);
  return Math.max(padding, Math.min(clearance, Math.floor(viewportHeight * 0.25)));
}

/**
 * Manages open state, outside-click/Escape dismissal, resetKey closing, ResizeObserver
 * tracking, safe auto-close, and Portal viewport-clamped positioning for header popovers.
 */
export function useAnchoredPopover<TPanel extends HTMLElement = HTMLDivElement>({
  preferredWidth,
  fallbackHeight = DEFAULT_POPOVER_FALLBACK_HEIGHT,
  padding = DEFAULT_POPOVER_PADDING,
  bottomInset,
  gap = DEFAULT_POPOVER_GAP,
  align = "right",
  resetKey,
  matchTriggerMinWidth = false,
}: UseAnchoredPopoverOptions) {
  const [open, setOpen] = useState(false);
  const [layout, setLayout] = useState<(PopoverCoords & { minWidth?: number }) | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<TPanel | null>(null);
  const hadTriggerGeometryRef = useRef(false);
  const popoverId = useId();

  const openPopover = useCallback(() => setOpen(true), []);
  const closePopover = useCallback(() => setOpen(false), []);
  const togglePopover = useCallback(() => setOpen((prev) => !prev), []);

  useEffect(() => {
    setOpen(false);
  }, [resetKey]);

  const updatePosition = useCallback(() => {
    const triggerEl = triggerRef.current;
    const panelEl = panelRef.current;
    if (typeof window === "undefined") return;
    if (!triggerEl || !triggerEl.isConnected) {
      setOpen(false);
      return;
    }
    if (!panelEl) return;

    const viewport = { width: window.innerWidth, height: window.innerHeight };
    const triggerRect = triggerEl.getBoundingClientRect();
    if (isTriggerUnavailable(triggerEl, triggerRect, viewport, hadTriggerGeometryRef.current)) {
      setOpen(false);
      return;
    }
    if (triggerRect.width > 0 || triggerRect.height > 0) {
      hadTriggerGeometryRef.current = true;
    }

    const panelRect = panelEl.getBoundingClientRect();
    const maxAllowedWidth = Math.max(0, viewport.width - padding * 2);
    const minWidth = matchTriggerMinWidth
      ? Math.round(Math.min(triggerRect.width, maxAllowedWidth))
      : undefined;
    const effectivePanelWidth =
      minWidth !== undefined && minWidth > 0
        ? Math.max(panelRect.width > 0 ? panelRect.width : preferredWidth, minWidth)
        : panelRect.width;
    const measuredPanelHeight = Math.max(panelRect.height, panelEl.scrollHeight);
    const resolvedBottomInset = resolveDockBottomInset(padding, viewport.height, bottomInset);

    const next = computeAnchoredPopoverPosition(
      triggerRect,
      { width: effectivePanelWidth, height: measuredPanelHeight },
      viewport,
      { preferredWidth, fallbackHeight, padding, bottomInset: resolvedBottomInset, gap, align }
    );

    setLayout((prev) =>
      prev &&
      prev.top === next.top &&
      prev.left === next.left &&
      prev.maxHeight === next.maxHeight &&
      prev.minWidth === minWidth
        ? prev
        : { ...next, minWidth }
    );
  }, [preferredWidth, fallbackHeight, padding, bottomInset, gap, align, matchTriggerMinWidth]);

  useLayoutEffect(() => {
    if (!open) {
      hadTriggerGeometryRef.current = false;
      setLayout(null);
      return;
    }
    updatePosition();
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      const insideWrap = wrapRef.current?.contains(target) ?? false;
      const insidePanel = panelRef.current?.contains(target) ?? false;
      if (!insideWrap && !insidePanel) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        event.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    let rafId: number | null = null;
    const scheduleUpdatePosition = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        updatePosition();
      });
    };

    const handleScroll = (event: Event) => {
      const target = event.target;
      if (target instanceof Node && panelRef.current?.contains(target)) {
        return;
      }
      scheduleUpdatePosition();
    };
    const handleVisibilityChange = () => {
      if (document.hidden) {
        setOpen(false);
      }
    };

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(scheduleUpdatePosition);
      if (triggerRef.current) resizeObserver.observe(triggerRef.current);
      if (panelRef.current) resizeObserver.observe(panelRef.current);
    }

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("resize", scheduleUpdatePosition);
    window.addEventListener("scroll", handleScroll, { capture: true, passive: true });
    return () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
      resizeObserver?.disconnect();
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("resize", scheduleUpdatePosition);
      window.removeEventListener("scroll", handleScroll, { capture: true });
    };
  }, [open, updatePosition]);

  const portalStyle: CSSProperties = layout
    ? {
        top: `${layout.top}px`,
        left: `${layout.left}px`,
        ...(layout.maxHeight > 0 ? { maxHeight: `${layout.maxHeight}px` } : {}),
        ...(layout.minWidth !== undefined && layout.minWidth > 0
          ? { minWidth: `${layout.minWidth}px` }
          : {}),
      }
    : { top: "-9999px", left: "-9999px" };

  return {
    open,
    isPositioned: layout !== null,
    popoverId,
    wrapRef,
    triggerRef,
    panelRef,
    portalStyle,
    openPopover,
    closePopover,
    togglePopover,
  };
}
