import {
  createContext,
  ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import {
  ActiveTooltipSnapshot,
  applyTooltipPosition,
  createTooltipStore,
  DEFAULT_TOOLTIP_HANDOFF_WINDOW_MS,
  DEFAULT_TOOLTIP_OPEN_DELAY_MS,
  TOOLTIP_PLACEMENT_CLASSES,
  TooltipStore,
} from "./tooltipStore";

export interface TooltipProviderProps {
  children: ReactNode;
  openDelayMs?: number;
  handoffWindowMs?: number;
}

export const TooltipControllerContext = createContext<TooltipStore | null>(null);

export function TooltipPortalHost({ store }: { store: TooltipStore }) {
  const [snapshot, setSnapshot] = useState<ActiveTooltipSnapshot | null>(() =>
    store.getSnapshot()
  );
  const tooltipRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setSnapshot(store.getSnapshot());
    return store.subscribe(() => {
      setSnapshot(store.getSnapshot());
    });
  }, [store]);

  const rawContent = snapshot ? snapshot.entry.getContent() : null;
  const resolvedContent = typeof rawContent === "function" ? rawContent() : rawContent;
  const isVisible =
    snapshot !== null &&
    resolvedContent !== null &&
    resolvedContent !== undefined &&
    resolvedContent !== false;

  useLayoutEffect(() => {
    const tooltipEl = tooltipRef.current;
    if (!tooltipEl) return;
    if (!isVisible || !snapshot) {
      tooltipEl.classList.remove("is-positioned", "is-handoff", ...TOOLTIP_PLACEMENT_CLASSES);
      tooltipEl.style.top = "";
      tooltipEl.style.left = "";
      tooltipEl.style.removeProperty("--tooltip-arrow-offset");
      return;
    }
    applyTooltipPosition(
      snapshot.entry.triggerEl,
      tooltipEl,
      snapshot.entry.preferredPlacement,
      snapshot.isHandoff
    );
  }, [isVisible, snapshot]);

  useEffect(() => {
    if (!isVisible || typeof window === "undefined") return;

    const handleDismiss = () => store.dismiss();
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        store.dismiss();
      }
    };
    let resizeRafId: number | null = null;
    const handleResize = () => {
      if (resizeRafId !== null) return;
      resizeRafId = window.requestAnimationFrame(() => {
        resizeRafId = null;
        const current = store.getSnapshot();
        const tooltipEl = tooltipRef.current;
        if (!current || !tooltipEl) return;
        applyTooltipPosition(
          current.entry.triggerEl,
          tooltipEl,
          current.entry.preferredPlacement,
          true
        );
      });
    };

    window.addEventListener("scroll", handleDismiss, { capture: true, passive: true });
    window.addEventListener("resize", handleResize);
    window.addEventListener("blur", handleDismiss);
    window.addEventListener("keydown", handleKeyDown, true);
    return () => {
      if (resizeRafId !== null) {
        window.cancelAnimationFrame(resizeRafId);
      }
      window.removeEventListener("scroll", handleDismiss, { capture: true });
      window.removeEventListener("resize", handleResize);
      window.removeEventListener("blur", handleDismiss);
      window.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [isVisible, store]);

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      ref={tooltipRef}
      id={isVisible && snapshot ? snapshot.entry.id : undefined}
      role={isVisible ? "tooltip" : undefined}
      aria-hidden={!isVisible || undefined}
      hidden={!isVisible}
      data-testid={
        isVisible && snapshot ? (snapshot.entry.tooltipTestId ?? "rich-tooltip") : undefined
      }
      className="ui-tooltip-surface"
    >
      {isVisible ? <div className="ui-tooltip-body">{resolvedContent}</div> : null}
    </div>,
    document.body
  );
}

/**
 * Singleton portal provider for `Tooltip` with hover-intent delay and warm handoff
 * between adjacent triggers. Keeps portal state isolated in `TooltipPortalHost` so
 * opening or closing a tooltip never re-renders descendant subtrees.
 */
export function TooltipProvider({
  children,
  openDelayMs = DEFAULT_TOOLTIP_OPEN_DELAY_MS,
  handoffWindowMs = DEFAULT_TOOLTIP_HANDOFF_WINDOW_MS,
}: TooltipProviderProps) {
  const storeRef = useRef<TooltipStore | null>(null);
  if (!storeRef.current) {
    storeRef.current = createTooltipStore(openDelayMs, handoffWindowMs);
  }
  storeRef.current.setConfig(openDelayMs, handoffWindowMs);

  useEffect(() => {
    const store = storeRef.current;
    return () => {
      store?.dismiss();
    };
  }, []);

  return (
    <TooltipControllerContext.Provider value={storeRef.current}>
      {children}
      <TooltipPortalHost store={storeRef.current} />
    </TooltipControllerContext.Provider>
  );
}
