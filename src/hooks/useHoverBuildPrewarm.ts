import { useCallback, useEffect, useRef } from "react";
import { buildIpc } from "../services/ipc";

/** Minimum pointer dwell time before triggering a local disk-to-RAM pre-warm. */
export const HOVER_PREWARM_DWELL_MS = 180;

/** Quiet period after the last scroll event before hover pre-warms may schedule again. */
export const HOVER_PREWARM_SCROLL_COOLDOWN_MS = 150;

const sessionPrewarmedKeys = new Set<string>();

export interface HoverBuildPrewarmTarget {
  championId: number;
  queueId?: number | null;
  position?: string | null;
  tier?: string | null;
  region?: string | null;
  patch?: string | null;
}

export interface UseHoverBuildPrewarmOptions {
  dwellMs?: number;
  scrollCooldownMs?: number;
}

export interface HoverBuildPrewarmHandlers {
  schedulePrewarm: (target: HoverBuildPrewarmTarget) => void;
  cancelPrewarm: () => void;
  handleScroll: () => void;
}

function normalizeToken(value: string | null | undefined, lowercase: boolean): string {
  const trimmed = value?.trim() ?? "";
  return lowercase ? trimmed.toLowerCase() : trimmed;
}

function normalizeParam(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

/**
 * Builds the deterministic session deduplication key for a hover pre-warm target.
 */
export function buildHoverPrewarmKey(target: HoverBuildPrewarmTarget): string {
  const queueId = target.queueId ?? "";
  const position = normalizeToken(target.position, true);
  const tier = normalizeToken(target.tier, true);
  const region = normalizeToken(target.region, true);
  const patch = normalizeToken(target.patch, false);
  return `${target.championId}:${queueId}:${position}:${tier}:${region}:${patch}`;
}

/**
 * Clears the session-level deduplication set for hover build pre-warms.
 */
export function clearHoverBuildPrewarmCache(): void {
  sessionPrewarmedKeys.clear();
}

/**
 * Lightweight hover-intent pre-warm hook with zero React state/re-renders.
 * Schedules a fire-and-forget local disk-to-RAM promotion after dwelling on a champion row
 * for at least `180 ms`, cancels immediately on leave or scroll, and deduplicates per session key.
 */
export function useHoverBuildPrewarm(
  options?: UseHoverBuildPrewarmOptions
): HoverBuildPrewarmHandlers {
  const dwellMsRef = useRef(HOVER_PREWARM_DWELL_MS);
  const scrollCooldownMsRef = useRef(HOVER_PREWARM_SCROLL_COOLDOWN_MS);
  dwellMsRef.current = Math.max(
    HOVER_PREWARM_DWELL_MS,
    options?.dwellMs ?? HOVER_PREWARM_DWELL_MS
  );
  scrollCooldownMsRef.current = Math.max(
    0,
    options?.scrollCooldownMs ?? HOVER_PREWARM_SCROLL_COOLDOWN_MS
  );

  const dwellTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isScrollingRef = useRef(false);

  const cancelPrewarm = useCallback(() => {
    if (dwellTimerRef.current !== null) {
      clearTimeout(dwellTimerRef.current);
      dwellTimerRef.current = null;
    }
  }, []);

  const schedulePrewarm = useCallback(
    (target: HoverBuildPrewarmTarget) => {
      cancelPrewarm();

      if (!Number.isFinite(target.championId) || target.championId <= 0) {
        return;
      }
      if (isScrollingRef.current) {
        return;
      }

      const key = buildHoverPrewarmKey(target);
      if (sessionPrewarmedKeys.has(key)) {
        return;
      }

      const championId = target.championId;
      const queueId = target.queueId ?? null;
      const position = normalizeParam(target.position);
      const tier = normalizeParam(target.tier);
      const region = normalizeParam(target.region);
      const patch = normalizeParam(target.patch);

      dwellTimerRef.current = setTimeout(() => {
        dwellTimerRef.current = null;
        if (isScrollingRef.current || sessionPrewarmedKeys.has(key)) {
          return;
        }
        sessionPrewarmedKeys.add(key);
        void buildIpc
          .prewarmCachedBuildFromDisk(championId, queueId, position, tier, region, patch)
          .catch(() => {});
      }, dwellMsRef.current);
    },
    [cancelPrewarm]
  );

  const handleScroll = useCallback(() => {
    cancelPrewarm();
    isScrollingRef.current = true;
    if (scrollTimerRef.current !== null) {
      clearTimeout(scrollTimerRef.current);
    }
    scrollTimerRef.current = setTimeout(() => {
      scrollTimerRef.current = null;
      isScrollingRef.current = false;
    }, scrollCooldownMsRef.current);
  }, [cancelPrewarm]);

  useEffect(() => {
    return () => {
      if (dwellTimerRef.current !== null) {
        clearTimeout(dwellTimerRef.current);
        dwellTimerRef.current = null;
      }
      if (scrollTimerRef.current !== null) {
        clearTimeout(scrollTimerRef.current);
        scrollTimerRef.current = null;
      }
      isScrollingRef.current = false;
    };
  }, []);

  return { schedulePrewarm, cancelPrewarm, handleScroll };
}
