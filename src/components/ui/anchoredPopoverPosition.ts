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

export const DEFAULT_POPOVER_PADDING = 16;
export const DEFAULT_POPOVER_GAP = 8;
export const DEFAULT_POPOVER_FALLBACK_HEIGHT = 280;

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
  const padding = options.padding ?? DEFAULT_POPOVER_PADDING;
  const gap = options.gap ?? DEFAULT_POPOVER_GAP;

  const maxAllowedWidth = Math.max(0, viewport.width - padding * 2);
  const measuredWidth = panel.width > 0 ? panel.width : options.preferredWidth;
  const effectiveWidth = Math.min(measuredWidth, maxAllowedWidth);

  const maxAllowedHeight = Math.max(0, viewport.height - padding * 2);
  const measuredHeight =
    panel.height > 0 ? panel.height : (options.fallbackHeight ?? DEFAULT_POPOVER_FALLBACK_HEIGHT);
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
 * Returns `true` when the anchor trigger is detached, hidden (`display: none` / `visibility: hidden`
 * when collapsed on either axis; skips `getComputedStyle` when `width > 0 && height > 0`),
 * collapsed to `0x0` after previously having layout geometry, or scrolled completely out of the viewport.
 */
export function isTriggerUnavailable(
  triggerEl: HTMLElement,
  triggerRect: PopoverRect,
  viewport: PopoverViewport,
  hadGeometry: boolean
): boolean {
  if (!triggerEl.isConnected || viewport.width <= 0 || viewport.height <= 0) {
    return true;
  }

  const hasPositiveArea = triggerRect.width > 0 && triggerRect.height > 0;
  if (
    !hasPositiveArea &&
    typeof window !== "undefined" &&
    typeof window.getComputedStyle === "function"
  ) {
    const style = window.getComputedStyle(triggerEl);
    if (style.display === "none" || style.visibility === "hidden") {
      return true;
    }
  }

  const hasGeometry = triggerRect.width > 0 || triggerRect.height > 0;
  if (!hasGeometry) {
    return hadGeometry;
  }

  return (
    triggerRect.bottom <= 0 ||
    triggerRect.top >= viewport.height ||
    triggerRect.right <= 0 ||
    triggerRect.left >= viewport.width
  );
}
