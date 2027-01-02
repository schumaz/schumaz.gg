import { useCallback, useEffect, useRef, useState } from "react";
import { AppLocale, MatchScoreboardDetail } from "../../types";
import { profileIpc, settingsIpc } from "../../services/ipc";

export const MAX_SCOREBOARD_CACHE_ENTRIES = 16;

export type ScoreboardEntryState =
  | { status: "idle" | "loading" | "offline" | "error" }
  | { status: "ready"; data: MatchScoreboardDetail };

const IDLE_ENTRY: ScoreboardEntryState = { status: "idle" };
const LOADING_ENTRY: ScoreboardEntryState = { status: "loading" };
const OFFLINE_ENTRY: ScoreboardEntryState = { status: "offline" };
const ERROR_ENTRY: ScoreboardEntryState = { status: "error" };

function isValidScoreboardDetail(value: unknown): value is MatchScoreboardDetail {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<MatchScoreboardDetail>;
  return (
    typeof candidate.game_id === "number" &&
    (Array.isArray(candidate.teams) || Array.isArray(candidate.arena_teams))
  );
}

function touchLruEntry(
  cache: Map<number, MatchScoreboardDetail>,
  gameId: number
): MatchScoreboardDetail | undefined {
  const cached = cache.get(gameId);
  if (cached === undefined) return undefined;
  cache.delete(gameId);
  cache.set(gameId, cached);
  return cached;
}

function setLruEntry(
  cache: Map<number, MatchScoreboardDetail>,
  gameId: number,
  detail: MatchScoreboardDetail,
  maxEntries: number
): number[] {
  if (cache.has(gameId)) {
    cache.delete(gameId);
  }
  cache.set(gameId, detail);

  const evictedIds: number[] = [];
  while (cache.size > maxEntries) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey === undefined) break;
    cache.delete(oldestKey);
    evictedIds.push(oldestKey);
  }
  return evictedIds;
}

/**
 * On-demand LRU-capped RAM loader for `/lol-match-history/v1/games/{gameId}` scoreboards.
 * Deduplicates concurrent requests per `gameId` and resets cleanly on account/refresh/locale/cache-clear events.
 */
export function useMatchScoreboard(
  isLcuConnected: boolean,
  resetKey?: unknown,
  locale?: AppLocale,
  maxEntries = MAX_SCOREBOARD_CACHE_ENTRIES
) {
  const [entries, setEntries] = useState<Record<number, ScoreboardEntryState>>({});
  const [clearSeq, setClearSeq] = useState(0);
  const cacheRef = useRef<Map<number, MatchScoreboardDetail>>(new Map());
  const inFlightRef = useRef<Map<number, Promise<void>>>(new Map());
  const epochRef = useRef(0);
  const effectiveMaxEntries = Math.max(1, maxEntries);

  const clearCache = useCallback(() => {
    epochRef.current += 1;
    cacheRef.current.clear();
    inFlightRef.current.clear();
    setEntries({});
  }, []);

  useEffect(() => {
    clearCache();
  }, [resetKey, locale, clearCache]);

  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | null = null;

    void settingsIpc
      .onCacheCleared((scope) => {
        if (!active || (scope !== "builds" && scope !== "all")) return;
        clearCache();
        setClearSeq((prev) => prev + 1);
      })
      .then((dispose) => {
        if (!active) {
          dispose();
          return;
        }
        unlisten = dispose;
      })
      .catch(() => {});

    return () => {
      active = false;
      unlisten?.();
    };
  }, [clearCache]);

  const loadScoreboard = useCallback(
    async (gameId: number) => {
      if (gameId <= 0) return;

      const cached = touchLruEntry(cacheRef.current, gameId);
      if (cached) {
        setEntries((prev) => {
          const existing = prev[gameId];
          return existing?.status === "ready" && existing.data === cached
            ? prev
            : { ...prev, [gameId]: { status: "ready", data: cached } };
        });
        return;
      }

      if (!isLcuConnected) {
        setEntries((prev) =>
          prev[gameId]?.status === "offline"
            ? prev
            : { ...prev, [gameId]: OFFLINE_ENTRY }
        );
        return;
      }

      if (inFlightRef.current.has(gameId)) {
        return;
      }

      const reqEpoch = epochRef.current;
      setEntries((prev) => ({ ...prev, [gameId]: LOADING_ENTRY }));

      const task = (async () => {
        try {
          const detail = await profileIpc.getMatchScoreboardDetail(gameId);
          if (epochRef.current !== reqEpoch) return;
          if (!isValidScoreboardDetail(detail)) {
            setEntries((prev) => ({ ...prev, [gameId]: ERROR_ENTRY }));
            return;
          }
          const evictedIds = setLruEntry(cacheRef.current, gameId, detail, effectiveMaxEntries);
          setEntries((prev) => {
            const next: Record<number, ScoreboardEntryState> = { ...prev };
            for (const evictedId of evictedIds) {
              delete next[evictedId];
            }
            next[gameId] = { status: "ready", data: detail };
            return next;
          });
        } catch {
          if (epochRef.current === reqEpoch) {
            setEntries((prev) => ({ ...prev, [gameId]: ERROR_ENTRY }));
          }
        } finally {
          if (epochRef.current === reqEpoch) {
            inFlightRef.current.delete(gameId);
          }
        }
      })();

      inFlightRef.current.set(gameId, task);
      await task;
    },
    [isLcuConnected, effectiveMaxEntries]
  );

  const retryScoreboard = useCallback(
    async (gameId: number) => {
      cacheRef.current.delete(gameId);
      await loadScoreboard(gameId);
    },
    [loadScoreboard]
  );

  const getEntry = useCallback(
    (gameId: number): ScoreboardEntryState => {
      const cached = cacheRef.current.get(gameId);
      if (cached) {
        const existing = entries[gameId];
        if (existing?.status === "ready" && existing.data === cached) {
          return existing;
        }
        return { status: "ready", data: cached };
      }
      if (!isLcuConnected) {
        return OFFLINE_ENTRY;
      }
      return entries[gameId] ?? IDLE_ENTRY;
    },
    [entries, isLcuConnected]
  );

  return {
    getEntry,
    loadScoreboard,
    retryScoreboard,
    clearCache,
    clearSeq,
  };
}
