import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ActiveTab } from "../types";

export type TabTransitionDirection = "forward" | "backward";

export const TAB_ORDER: Record<ActiveTab, number> = {
  profile: 0,
  runes: 1,
  ranked: 2,
  arena: 3,
  aram: 4,
  settings: 5,
};

export const TAB_TRANSITION_CLEANUP_MS = 260;

export interface TabTransitionState {
  enteringTab: ActiveTab | null;
  exitingTab: ActiveTab | null;
  direction: TabTransitionDirection;
}

interface CommittedTabTransitionState extends TabTransitionState {
  currentTab: ActiveTab;
  generation: number;
}

/**
 * Resolves the directional axis between two top-level navigation dock tabs.
 */
export function getTabTransitionDirection(
  from: ActiveTab,
  to: ActiveTab
): TabTransitionDirection {
  return TAB_ORDER[to] >= TAB_ORDER[from] ? "forward" : "backward";
}

/**
 * Tracks synchronous tab transitions so `.tabs-viewport` commits entering,
 * exiting, and directional attributes in the exact same render as `activeTab`
 * without triggering a synchronous double-render via `setState` during render.
 */
export function useTabTransition(
  activeTab: ActiveTab,
  disabled = false
): TabTransitionState {
  const committedRef = useRef<CommittedTabTransitionState>({
    currentTab: activeTab,
    enteringTab: null,
    exitingTab: null,
    direction: "forward",
    generation: 0,
  });
  const [clearedGeneration, setClearedGeneration] = useState(0);

  const committed = committedRef.current;
  const tabChanged = committed.currentTab !== activeTab;
  const generation = tabChanged ? committed.generation + 1 : committed.generation;
  const direction = tabChanged
    ? getTabTransitionDirection(committed.currentTab, activeTab)
    : committed.direction;
  const isCleared = clearedGeneration >= generation;
  const enteringTab = disabled
    ? null
    : tabChanged
      ? activeTab
      : isCleared
        ? null
        : committed.enteringTab;
  const exitingTab = disabled
    ? null
    : tabChanged
      ? committed.currentTab
      : isCleared
        ? null
        : committed.exitingTab;

  useLayoutEffect(() => {
    committedRef.current = {
      currentTab: activeTab,
      enteringTab,
      exitingTab,
      direction,
      generation,
    };
  }, [activeTab, enteringTab, exitingTab, direction, generation]);

  useEffect(() => {
    if (disabled || (enteringTab === null && exitingTab === null)) {
      return;
    }

    const activeGeneration = generation;
    const timer = window.setTimeout(() => {
      setClearedGeneration((prev) => Math.max(prev, activeGeneration));
    }, TAB_TRANSITION_CLEANUP_MS);

    return () => window.clearTimeout(timer);
  }, [disabled, generation, enteringTab, exitingTab]);

  return useMemo(
    () => ({
      enteringTab,
      exitingTab,
      direction,
    }),
    [enteringTab, exitingTab, direction]
  );
}
