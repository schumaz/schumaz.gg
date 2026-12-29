import { lazy } from "react";

const loadChampSelectTab = () =>
  import("./features/champ-select/ChampSelectTab").then((m) => ({
    default: m.ChampSelectTab,
  }));

export const ChampSelectTab = lazy(loadChampSelectTab);
export const RankedTab = lazy(() =>
  import("./features/ranked/RankedTab").then((m) => ({ default: m.RankedTab }))
);
export const ArenaTab = lazy(() =>
  import("./features/arena/ArenaTab").then((m) => ({ default: m.ArenaTab }))
);
export const AramTab = lazy(() =>
  import("./features/aram/AramTab").then((m) => ({ default: m.AramTab }))
);
export const SettingsTab = lazy(() =>
  import("./features/settings/SettingsTab").then((m) => ({
    default: m.SettingsTab,
  }))
);
export const LanguageOnboardingModal = lazy(() =>
  import("./features/settings/LanguageOnboardingModal").then((m) => ({
    default: m.LanguageOnboardingModal,
  }))
);
export const FlashOnboardingModal = lazy(() =>
  import("./features/settings/FlashOnboardingModal").then((m) => ({
    default: m.FlashOnboardingModal,
  }))
);

let champSelectPrefetchPromise: Promise<unknown> | null = null;

/**
 * Preloads the ChampSelectTab chunk so auto-navigation on champion hover/lock
 * resolves without waiting for a dynamic import fetch.
 */
export function prefetchChampSelectTab(): void {
  if (champSelectPrefetchPromise) return;
  champSelectPrefetchPromise = loadChampSelectTab().catch(() => {
    champSelectPrefetchPromise = null;
  });
}

type IdleWindow = Window & {
  requestIdleCallback?: (cb: () => void, opts?: { timeout?: number }) => number;
  cancelIdleCallback?: (id: number) => void;
};

/**
 * Schedules idle-time prefetching of ChampSelectTab once the LCU summoner connects.
 */
export function scheduleChampSelectTabPrefetch(): () => void {
  if (champSelectPrefetchPromise || typeof window === "undefined") {
    return () => {};
  }
  const win = window as IdleWindow;
  if (typeof win.requestIdleCallback === "function") {
    const idleId = win.requestIdleCallback(() => prefetchChampSelectTab(), {
      timeout: 2000,
    });
    return () => win.cancelIdleCallback?.(idleId);
  }
  const timerId = window.setTimeout(() => prefetchChampSelectTab(), 250);
  return () => window.clearTimeout(timerId);
}
