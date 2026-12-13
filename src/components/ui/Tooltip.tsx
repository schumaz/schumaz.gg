import {
  AriaRole,
  ReactNode,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { TooltipPlacement } from "./tooltipPosition";
import {
  TooltipControllerContext,
  TooltipPortalHost,
  TooltipProvider,
  TooltipProviderProps,
} from "./TooltipProvider";
import {
  createTooltipStore,
  DEFAULT_TOOLTIP_HANDOFF_WINDOW_MS,
  DEFAULT_TOOLTIP_OPEN_DELAY_MS,
  TooltipContent,
  TooltipEntry,
  TooltipStore,
} from "./tooltipStore";

export {
  DEFAULT_TOOLTIP_HANDOFF_WINDOW_MS,
  DEFAULT_TOOLTIP_OPEN_DELAY_MS,
  TooltipProvider,
};
export type { TooltipContent, TooltipProviderProps };

export interface TooltipProps {
  /** Static ReactNode or lazy factory invoked only while the tooltip is open. */
  content: TooltipContent;
  children: ReactNode;
  preferredPlacement?: TooltipPlacement;
  /** Set `false` when wrapping a `<button>` or placing inside an existing `<button>`. */
  focusable?: boolean;
  /** Optional wrapper class applied to the inline trigger element. */
  triggerClassName?: string;
  /** Optional ARIA role applied to the trigger element (e.g. `"img"`). */
  triggerRole?: AriaRole;
  /** Optional test ID on the trigger element. */
  triggerTestId?: string;
  /** Optional accessible label on the trigger when `focusable` is enabled. */
  ariaLabel?: string;
  /** Optional test ID on the rendered tooltip portal. */
  tooltipTestId?: string;
}

/**
 * Pure visual portal tooltip with hover-intent delay, warm handoff via singleton
 * `TooltipProvider`, lazy content rendering, viewport-lock clamping (`100vw × 100vh`),
 * keyboard focus accessibility, and `prefers-reduced-motion` support.
 */
export function Tooltip({
  content,
  children,
  preferredPlacement = "top",
  focusable = true,
  triggerClassName,
  triggerRole,
  triggerTestId,
  ariaLabel,
  tooltipTestId,
}: TooltipProps) {
  const tooltipId = useId();
  const triggerRef = useRef<HTMLSpanElement | null>(null);
  const contextStore = useContext(TooltipControllerContext);
  const localStoreRef = useRef<TooltipStore | null>(null);
  if (!contextStore && !localStoreRef.current) {
    localStoreRef.current = createTooltipStore();
  }
  const store = contextStore ?? localStoreRef.current!;

  const [isOpen, setIsOpen] = useState(false);
  const [hasLocalPortal, setHasLocalPortal] = useState(false);

  const latestPropsRef = useRef({ content, preferredPlacement, tooltipTestId });
  latestPropsRef.current = { content, preferredPlacement, tooltipTestId };

  const hasContent = content !== null && content !== undefined && content !== false;

  const getContent = useCallback(() => latestPropsRef.current.content, []);

  const handleActiveChange = useCallback(
    (active: boolean) => {
      if (active && !contextStore) {
        setHasLocalPortal(true);
      }
      setIsOpen(active);
    },
    [contextStore]
  );

  const buildEntry = useCallback((): TooltipEntry | null => {
    const triggerEl = triggerRef.current;
    if (!triggerEl) return null;
    return {
      id: tooltipId,
      triggerEl,
      getContent,
      preferredPlacement: latestPropsRef.current.preferredPlacement,
      tooltipTestId: latestPropsRef.current.tooltipTestId,
      onActiveChange: handleActiveChange,
    };
  }, [tooltipId, getContent, handleActiveChange]);

  const lastSyncedRef = useRef<{
    content: TooltipContent;
    preferredPlacement: TooltipPlacement;
    tooltipTestId: string | undefined;
  } | null>(null);

  useEffect(() => {
    if (!hasContent) {
      store.close(tooltipId);
    }
  }, [hasContent, store, tooltipId]);

  useEffect(() => {
    if (!isOpen) {
      lastSyncedRef.current = null;
      return;
    }
    const prev = lastSyncedRef.current;
    lastSyncedRef.current = { content, preferredPlacement, tooltipTestId };
    if (
      prev &&
      (prev.content !== content ||
        prev.preferredPlacement !== preferredPlacement ||
        prev.tooltipTestId !== tooltipTestId)
    ) {
      const entry = buildEntry();
      if (entry) {
        store.refresh(tooltipId, entry);
      }
    }
  }, [isOpen, content, preferredPlacement, tooltipTestId, buildEntry, store, tooltipId]);

  useEffect(() => {
    return () => {
      store.close(tooltipId);
    };
  }, [store, tooltipId]);

  const handleMouseEnter = useCallback(() => {
    const entry = buildEntry();
    if (entry) {
      store.open(entry, { immediate: false });
    }
  }, [buildEntry, store]);

  const handleFocus = useCallback(() => {
    const entry = buildEntry();
    if (entry) {
      store.open(entry, { immediate: true });
    }
  }, [buildEntry, store]);

  const handleClose = useCallback(() => {
    store.close(tooltipId);
  }, [store, tooltipId]);

  if (!hasContent) {
    return <>{children}</>;
  }

  return (
    <>
      <span
        ref={triggerRef}
        role={triggerRole}
        data-testid={triggerTestId}
        className={`ui-tooltip-trigger${triggerClassName ? ` ${triggerClassName}` : ""}`}
        tabIndex={focusable ? 0 : undefined}
        aria-label={focusable ? ariaLabel : undefined}
        aria-describedby={isOpen ? tooltipId : undefined}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleClose}
        onFocus={handleFocus}
        onBlur={handleClose}
      >
        {children}
      </span>

      {!contextStore && hasLocalPortal && <TooltipPortalHost store={store} />}
    </>
  );
}
