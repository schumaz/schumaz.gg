import {
  AriaRole,
  Dispatch,
  ReactNode,
  RefObject,
  SetStateAction,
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

interface SyncedTooltipProps {
  content: TooltipContent;
  preferredPlacement: TooltipPlacement;
  tooltipTestId: string | undefined;
}

interface LatestTooltipProps extends SyncedTooltipProps {
  hasContextStore: boolean;
}

function createTooltipEntry(
  tooltipId: string,
  triggerRef: RefObject<HTMLSpanElement | null>,
  latestPropsRef: RefObject<LatestTooltipProps>,
  setHasLocalPortal: Dispatch<SetStateAction<boolean>>,
  setIsOpen: Dispatch<SetStateAction<boolean>>
): TooltipEntry | null {
  const triggerEl = triggerRef.current;
  if (!triggerEl) return null;
  const { preferredPlacement, tooltipTestId } = latestPropsRef.current;
  return {
    id: tooltipId,
    triggerEl,
    getContent: () => latestPropsRef.current.content,
    preferredPlacement,
    tooltipTestId,
    onActiveChange: (active: boolean) => {
      if (active && !latestPropsRef.current.hasContextStore) {
        setHasLocalPortal(true);
      }
      setIsOpen(active);
    },
  };
}

interface ActiveTooltipSyncProps extends SyncedTooltipProps {
  tooltipId: string;
  store: TooltipStore;
  triggerRef: RefObject<HTMLSpanElement | null>;
  latestPropsRef: RefObject<LatestTooltipProps>;
  setHasLocalPortal: Dispatch<SetStateAction<boolean>>;
  setIsOpen: Dispatch<SetStateAction<boolean>>;
}

/**
 * Mounted only while its parent `Tooltip` is open so closed tooltips never
 * schedule or re-run content-sync effects on parent re-renders.
 */
function ActiveTooltipSync({
  tooltipId,
  store,
  content,
  preferredPlacement,
  tooltipTestId,
  triggerRef,
  latestPropsRef,
  setHasLocalPortal,
  setIsOpen,
}: ActiveTooltipSyncProps) {
  const lastSyncedRef = useRef<SyncedTooltipProps | null>(null);

  useEffect(() => {
    const prev = lastSyncedRef.current;
    lastSyncedRef.current = { content, preferredPlacement, tooltipTestId };
    if (
      prev &&
      (prev.content !== content ||
        prev.preferredPlacement !== preferredPlacement ||
        prev.tooltipTestId !== tooltipTestId)
    ) {
      const entry = createTooltipEntry(
        tooltipId, triggerRef, latestPropsRef, setHasLocalPortal, setIsOpen
      );
      if (entry) store.refresh(tooltipId, entry);
    }
  }, [
    content, preferredPlacement, tooltipTestId,
    tooltipId, store, triggerRef, latestPropsRef, setHasLocalPortal, setIsOpen,
  ]);

  return null;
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

  const latestProps: LatestTooltipProps = {
    content,
    preferredPlacement,
    tooltipTestId,
    hasContextStore: contextStore !== null,
  };
  const latestPropsRef = useRef(latestProps);
  latestPropsRef.current = latestProps;

  const hasContent = content !== null && content !== undefined && content !== false;

  useEffect(() => {
    if (!hasContent) store.close(tooltipId);
  }, [hasContent, store, tooltipId]);

  useEffect(() => () => store.close(tooltipId), [store, tooltipId]);

  const handleMouseEnter = useCallback(() => {
    const entry = createTooltipEntry(
      tooltipId, triggerRef, latestPropsRef, setHasLocalPortal, setIsOpen
    );
    if (entry) store.open(entry, { immediate: false });
  }, [tooltipId, store]);

  const handleFocus = useCallback(() => {
    const entry = createTooltipEntry(
      tooltipId, triggerRef, latestPropsRef, setHasLocalPortal, setIsOpen
    );
    if (entry) store.open(entry, { immediate: true });
  }, [tooltipId, store]);

  const handleClose = useCallback(() => store.close(tooltipId), [tooltipId, store]);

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

      {isOpen && (
        <ActiveTooltipSync
          tooltipId={tooltipId}
          store={store}
          content={content}
          preferredPlacement={preferredPlacement}
          tooltipTestId={tooltipTestId}
          triggerRef={triggerRef}
          latestPropsRef={latestPropsRef}
          setHasLocalPortal={setHasLocalPortal}
          setIsOpen={setIsOpen}
        />
      )}

      {!contextStore && hasLocalPortal && <TooltipPortalHost store={store} />}
    </>
  );
}
