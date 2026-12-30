import { lazy } from "react";
import type { ProfileSubTab } from "./ProfileHeroCard";

const loadProfileMatchesCard = () =>
  import("./ProfileMatchesCard").then((m) => ({ default: m.ProfileMatchesCard }));

const loadProfileMasteriesView = () =>
  import("./ProfileMasteriesView").then((m) => ({ default: m.ProfileMasteriesView }));

export const ProfileMatchesCard = lazy(loadProfileMatchesCard);
export const ProfileMasteriesView = lazy(loadProfileMasteriesView);

const prefetchPromises = new Map<ProfileSubTab, Promise<unknown>>();

type IdleWindow = Window & {
  requestIdleCallback?: (cb: () => void, opts?: { timeout?: number }) => number;
  cancelIdleCallback?: (id: number) => void;
};

/**
 * Starts loading the lazy JS/CSS chunk for a Profile sub-tab once.
 * Resets the cached promise on rejection so transient failures can retry.
 */
export function prefetchProfileSubTab(tab: ProfileSubTab): void {
  if (tab === "overview" || prefetchPromises.has(tab)) return;
  const loader = tab === "matches" ? loadProfileMatchesCard : loadProfileMasteriesView;
  const promise = loader().catch(() => {
    prefetchPromises.delete(tab);
  });
  prefetchPromises.set(tab, promise);
}

/**
 * Resets cached chunk prefetch state (used by unit tests).
 */
export function resetProfileSubTabPrefetchCacheForTest(): void {
  prefetchPromises.clear();
}

function scheduleIdleTask(
  cb: () => void,
  opts: { timeout: number; fallbackDelayMs: number }
): () => void {
  if (typeof window === "undefined") return () => {};
  const win = window as IdleWindow;
  if (typeof win.requestIdleCallback === "function") {
    const idleId = win.requestIdleCallback(cb, { timeout: opts.timeout });
    return () => win.cancelIdleCallback?.(idleId);
  }
  const timerId = window.setTimeout(cb, opts.fallbackDelayMs);
  return () => window.clearTimeout(timerId);
}

/**
 * Prefetches lazy Profile sub-tab chunks in idle time and sequentially warms
 * parked keep-alive panels (`matches`, then `masteries`) without blocking boot.
 */
export function scheduleProfileSubTabsWarmup({
  enabled,
  onWarmTab,
}: {
  enabled: boolean;
  onWarmTab: (tab: ProfileSubTab) => void;
}): () => void {
  if (!enabled || typeof window === "undefined") return () => {};

  let disposed = false;
  let cancelStep2: (() => void) | null = null;

  const cancelStep1 = scheduleIdleTask(
    () => {
      if (disposed) return;
      prefetchProfileSubTab("matches");
      prefetchProfileSubTab("masteries");
      onWarmTab("matches");
      cancelStep2 = scheduleIdleTask(
        () => {
          if (disposed) return;
          onWarmTab("masteries");
        },
        { timeout: 1500, fallbackDelayMs: 250 }
      );
    },
    { timeout: 1200, fallbackDelayMs: 250 }
  );

  return () => {
    disposed = true;
    cancelStep1();
    cancelStep2?.();
  };
}
