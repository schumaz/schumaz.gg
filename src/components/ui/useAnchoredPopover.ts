import {
  CSSProperties,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

export interface PopoverRect {
  top: number;
  left: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export interface PopoverViewport {
  width: number;
  height: number;
}

export interface PopoverPositionOptions {
  preferredWidth: number;
  fallbackHeight?: number;
  padding?: number;
  gap?: number;
  align?: "right" | "left";
}

export interface PopoverCoords {
  top: number;
  left: number;
}

interface UseAnchoredPopoverOptions extends PopoverPositionOptions {
  resetKey?: string | number;
  matchTriggerMinWidth?: boolean;
}

const DEFAULT_PADDING = 16;
const DEFAULT_GAP = 8;
const DEFAULT_FALLBACK_HEIGHT = 280;

function clamp(value: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.min(Math.max(value, min), max);
}

/**
 * Computes fixed viewport coordinates for an anchored popover clamped inside the viewport
 * (`padding` inset on all edges), preventing right-edge clipping at compact window sizes (`840x600`).
 */
export function computeAnchoredPopoverPosition(
  trigger: PopoverRect,
  panel: { width: number; height: number },
  viewport: PopoverViewport,
  options: PopoverPositionOptions
): PopoverCoords {
  const padding = options.padding ?? DEFAULT_PADDING;
  const gap = options.gap ?? DEFAULT_GAP;

  const maxAllowedWidth = Math.max(0, viewport.width - padding * 2);
  const measuredWidth = panel.width > 0 ? panel.width : options.preferredWidth;
  const effectiveWidth = Math.min(measuredWidth, maxAllowedWidth);

  const maxAllowedHeight = Math.max(0, viewport.height - padding * 2);
  const measuredHeight =
    panel.height > 0 ? panel.height : (options.fallbackHeight ?? DEFAULT_FALLBACK_HEIGHT);
  const effectiveHeight = Math.min(measuredHeight, maxAllowedHeight);

  // Align right edge (default) or left edge with trigger, then clamp to viewport.
  const rawLeft =
    options.align === "left"
      ? trigger.left
      : trigger.right - effectiveWidth >= padding
        ? trigger.right - effectiveWidth
        : trigger.left;
  const maxLeft = Math.max(padding, viewport.width - effectiveWidth - padding);
  const left = Math.round(clamp(rawLeft, padding, maxLeft));

  // Prefer opening below the trigger; flip above only when below overflows and more space exists above.
  const spaceBelow = viewport.height - trigger.bottom - gap - padding;
  const spaceAbove = trigger.top - gap - padding;
  const placeBelow = effectiveHeight <= spaceBelow || spaceBelow >= spaceAbove;
  const rawTop = placeBelow
    ? trigger.bottom + gap
    : trigger.top - gap - effectiveHeight;
  const maxTop = Math.max(padding, viewport.height - effectiveHeight - padding);
  const top = Math.round(clamp(rawTop, padding, maxTop));

  return { top, left };
}

/**
 * Manages open state, outside-click/Escape dismissal, resetKey closing, and Portal
 * viewport-clamped positioning for header popovers.
 */
export function useAnchoredPopover<TPanel extends HTMLElement = HTMLDivElement>({
  preferredWidth,
  fallbackHeight = DEFAULT_FALLBACK_HEIGHT,
  padding = DEFAULT_PADDING,
  gap = DEFAULT_GAP,
  align = "right",
  resetKey,
  matchTriggerMinWidth = false,
}: UseAnchoredPopoverOptions) {
  const [open, setOpen] = useState(false);
  const [layout, setLayout] = useState<(PopoverCoords & { minWidth?: number }) | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<TPanel | null>(null);
  const popoverId = useId();

  const openPopover = useCallback(() => {
    setOpen(true);
  }, []);

  const closePopover = useCallback(() => {
    setOpen(false);
  }, []);

  const togglePopover = useCallback(() => {
    setOpen((prev) => !prev);
  }, []);

  useEffect(() => {
    setOpen(false);
  }, [resetKey]);

  const updatePosition = useCallback(() => {
    const triggerEl = triggerRef.current;
    const panelEl = panelRef.current;
    if (!triggerEl || !panelEl || typeof window === "undefined") return;

    const triggerRect = triggerEl.getBoundingClientRect();
    const panelRect = panelEl.getBoundingClientRect();
    const maxAllowedWidth = Math.max(0, window.innerWidth - padding * 2);
    const minWidth = matchTriggerMinWidth
      ? Math.round(Math.min(triggerRect.width, maxAllowedWidth))
      : undefined;
    const effectivePanelWidth =
      minWidth !== undefined && minWidth > 0
        ? Math.max(panelRect.width > 0 ? panelRect.width : preferredWidth, minWidth)
        : panelRect.width;

    const next = computeAnchoredPopoverPosition(
      triggerRect,
      { width: effectivePanelWidth, height: panelRect.height },
      { width: window.innerWidth, height: window.innerHeight },
      { preferredWidth, fallbackHeight, padding, gap, align }
    );

    setLayout((prev) =>
      prev &&
      prev.top === next.top &&
      prev.left === next.left &&
      prev.minWidth === minWidth
        ? prev
        : { ...next, minWidth }
    );
  }, [preferredWidth, fallbackHeight, padding, gap, align, matchTriggerMinWidth]);

  useLayoutEffect(() => {
    if (!open) {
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
      if (event.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [open, updatePosition]);

  const portalStyle: CSSProperties = layout
    ? {
        top: `${layout.top}px`,
        left: `${layout.left}px`,
        ...(layout.minWidth !== undefined && layout.minWidth > 0
          ? { minWidth: `${layout.minWidth}px` }
          : {}),
      }
    : {
        top: "-9999px",
        left: "-9999px",
      };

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
