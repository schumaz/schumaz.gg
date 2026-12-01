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
}

export interface PopoverCoords {
  top: number;
  left: number;
}

interface UseAnchoredPopoverOptions extends PopoverPositionOptions {
  resetKey?: string | number;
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

  // Align right edge with trigger when it fits; otherwise align left edge, then clamp to viewport.
  const rightAlignedLeft = trigger.right - effectiveWidth;
  const rawLeft = rightAlignedLeft >= padding ? rightAlignedLeft : trigger.left;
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
export function useAnchoredPopover({
  preferredWidth,
  fallbackHeight = DEFAULT_FALLBACK_HEIGHT,
  padding = DEFAULT_PADDING,
  gap = DEFAULT_GAP,
  resetKey,
}: UseAnchoredPopoverOptions) {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<PopoverCoords | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const popoverId = useId();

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
    const next = computeAnchoredPopoverPosition(
      triggerRect,
      { width: panelRect.width, height: panelRect.height },
      { width: window.innerWidth, height: window.innerHeight },
      { preferredWidth, fallbackHeight, padding, gap }
    );

    setCoords((prev) =>
      prev && prev.top === next.top && prev.left === next.left ? prev : next
    );
  }, [preferredWidth, fallbackHeight, padding, gap]);

  useLayoutEffect(() => {
    if (!open) {
      setCoords(null);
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

  const portalStyle: CSSProperties = coords
    ? {
        top: `${coords.top}px`,
        left: `${coords.left}px`,
      }
    : {
        top: "-9999px",
        left: "-9999px",
      };

  return {
    open,
    isPositioned: coords !== null,
    popoverId,
    wrapRef,
    triggerRef,
    panelRef,
    portalStyle,
    closePopover,
    togglePopover,
  };
}
