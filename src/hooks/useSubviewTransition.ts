import { useEffect, useLayoutEffect, useRef, useState } from "react";

export type SubviewMotionKind =
  | "none"
  | "drill-in"
  | "drill-out"
  | "swap-forward"
  | "swap-back";

export const SUBVIEW_MOTION_CLEANUP_MS = 230;

interface CommittedSubviewState {
  key: string;
  rank: number;
  wasTabActive: boolean;
  kind: SubviewMotionKind;
  generation: number;
}

/**
 * Maps a subview transition kind to its corresponding CSS animation class.
 */
export function resolveSubviewMotionClass(kind: SubviewMotionKind): string {
  switch (kind) {
    case "drill-in":
      return "subview-enter-forward";
    case "drill-out":
      return "subview-enter-back";
    case "swap-forward":
      return "subview-enter-swap-forward";
    case "swap-back":
      return "subview-enter-swap-back";
    case "none":
      return "";
  }
}

/**
 * Tracks intra-tab navigation changes in the same render pass as `viewKey`
 * without triggering a synchronous double-render via `setState` during render.
 * Emits an entry motion class only while the owning tab remains continuously active.
 */
export function useSubviewTransition(
  viewKey: string,
  viewRank: number,
  isTabActive: boolean,
  axis: "depth" | "horizontal" = "depth"
): string {
  const committedRef = useRef<CommittedSubviewState>({
    key: viewKey,
    rank: viewRank,
    wasTabActive: isTabActive,
    kind: "none",
    generation: 0,
  });
  const [clearedGeneration, setClearedGeneration] = useState(0);

  const committed = committedRef.current;
  const keyChanged = committed.key !== viewKey;
  const canAnimate = keyChanged && committed.wasTabActive && isTabActive;
  const generation = canAnimate ? committed.generation + 1 : committed.generation;
  const isCleared = clearedGeneration >= generation;

  let kind: SubviewMotionKind;
  if (!isTabActive) {
    kind = "none";
  } else if (canAnimate) {
    kind =
      axis === "horizontal"
        ? viewRank >= committed.rank
          ? "swap-forward"
          : "swap-back"
        : viewRank >= committed.rank
          ? "drill-in"
          : "drill-out";
  } else if (isCleared) {
    kind = "none";
  } else {
    kind = committed.kind;
  }

  useLayoutEffect(() => {
    committedRef.current = {
      key: viewKey,
      rank: viewRank,
      wasTabActive: isTabActive,
      kind,
      generation,
    };
  }, [viewKey, viewRank, isTabActive, kind, generation]);

  useEffect(() => {
    if (kind === "none") {
      return;
    }

    const activeGeneration = generation;
    const timer = window.setTimeout(() => {
      setClearedGeneration((prev) => Math.max(prev, activeGeneration));
    }, SUBVIEW_MOTION_CLEANUP_MS);

    return () => window.clearTimeout(timer);
  }, [kind, generation]);

  return isTabActive ? resolveSubviewMotionClass(kind) : "";
}
