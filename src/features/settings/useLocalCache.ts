import { useCallback, useEffect, useRef, useState } from "react";
import type { CacheClearScope, LocalCacheInfo } from "../../types";
import { assetsIpc, settingsIpc } from "../../services/ipc";

export type LocalCacheStatus = "idle" | "cleared" | "error";

export const LOCAL_CACHE_INFO_TTL_MS = 10_000;

const EMPTY_CACHE_INFO: LocalCacheInfo = {
  totalBytes: 0,
  assetsBytes: 0,
  dataBytes: 0,
  fileCount: 0,
};

function isValidLocalCacheInfo(value: unknown): value is LocalCacheInfo {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.totalBytes === "number" &&
    typeof candidate.assetsBytes === "number" &&
    typeof candidate.dataBytes === "number" &&
    typeof candidate.fileCount === "number"
  );
}

export function useLocalCache(
  enabled: boolean,
  onCacheCleared?: (scope: CacheClearScope) => void
) {
  const [cacheInfo, setCacheInfo] = useState<LocalCacheInfo | null>(null);
  const [loading, setLoading] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [status, setStatus] = useState<LocalCacheStatus>("idle");
  const isMountedRef = useRef(true);
  const refreshSeqRef = useRef(0);
  const clearSeqRef = useRef(0);
  const cacheOpSeqRef = useRef(0);
  const clearingRef = useRef(false);
  const lastFetchedAtRef = useRef(0);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      refreshSeqRef.current += 1;
      clearSeqRef.current += 1;
      cacheOpSeqRef.current += 1;
      clearingRef.current = false;
      lastFetchedAtRef.current = 0;
    };
  }, []);

  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | null = null;

    if (typeof settingsIpc.onCacheCleared === "function") {
      void settingsIpc
        .onCacheCleared(() => {
          if (!active) return;
          lastFetchedAtRef.current = 0;
        })
        .then((dispose) => {
          if (!active) {
            dispose();
            return;
          }
          unlisten = dispose;
        })
        .catch(() => {});
    }

    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  const refresh = useCallback(async () => {
    if (!assetsIpc.isTauriRuntime()) return;
    const refreshSeq = ++refreshSeqRef.current;
    const opSeq = ++cacheOpSeqRef.current;
    setLoading(true);
    try {
      const info = await settingsIpc.getLocalCacheInfo();
      if (!isMountedRef.current || cacheOpSeqRef.current !== opSeq) return;
      lastFetchedAtRef.current = Date.now();
      setCacheInfo(isValidLocalCacheInfo(info) ? info : EMPTY_CACHE_INFO);
    } catch {
      if (isMountedRef.current && cacheOpSeqRef.current === opSeq) {
        setStatus("error");
      }
    } finally {
      if (isMountedRef.current && refreshSeqRef.current === refreshSeq) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    setStatus("idle");
    const isFresh =
      lastFetchedAtRef.current > 0 &&
      Date.now() - lastFetchedAtRef.current < LOCAL_CACHE_INFO_TTL_MS;
    if (isFresh) return;
    void refresh();
  }, [enabled, refresh]);

  const clearCache = useCallback(
    async (scope: CacheClearScope) => {
      if (clearingRef.current) return;
      clearingRef.current = true;
      lastFetchedAtRef.current = 0;
      const clearSeq = ++clearSeqRef.current;
      const opSeq = ++cacheOpSeqRef.current;
      setClearing(true);
      setStatus("idle");
      try {
        const info = await settingsIpc.clearLocalCache(scope);
        onCacheCleared?.(scope);
        if (!isMountedRef.current || cacheOpSeqRef.current !== opSeq) return;
        setCacheInfo(isValidLocalCacheInfo(info) ? info : EMPTY_CACHE_INFO);
        setStatus("cleared");
      } catch {
        if (isMountedRef.current && cacheOpSeqRef.current === opSeq) {
          setStatus("error");
        }
      } finally {
        if (clearSeqRef.current === clearSeq) {
          clearingRef.current = false;
          if (isMountedRef.current) {
            setClearing(false);
          }
        }
      }
    },
    [onCacheCleared]
  );

  return {
    cacheInfo,
    loading,
    clearing,
    status,
    refresh,
    clearCache,
  };
}
