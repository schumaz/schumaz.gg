import { useCallback, useRef, useState } from "react";
import { AppLocale, AramChampionRank, AramMode } from "../../types";
import { aramIpc } from "../../services/ipc";
import { translate } from "../../i18n";
import { buildAramTierCacheKey } from "./aramStorage";

/**
 * Manages cached ARAM & ARAM Mayhem champion tier lists with race-safe sequence tracking.
 */
export function useAramTierLists(locale: AppLocale) {
  const [tierLists, setTierLists] = useState<Partial<Record<AramMode, AramChampionRank[]>>>({});
  const [tierLoading, setTierLoading] = useState<Partial<Record<AramMode, boolean>>>({});
  const [tierErrors, setTierErrors] = useState<Partial<Record<AramMode, string | null>>>({});

  const tierCacheRef = useRef<Record<string, AramChampionRank[]>>({});
  const tierFetchingRef = useRef<Record<string, boolean>>({});
  const tierSeqRef = useRef<Record<AramMode, number>>({ aram: 0, aram_mayhem: 0 });
  const tierListsRef = useRef(tierLists);
  tierListsRef.current = tierLists;

  const fetchTierList = useCallback(
    async (mode: AramMode, force = false) => {
      const cacheKey = buildAramTierCacheKey(mode, locale);
      const cached = !force ? tierCacheRef.current[cacheKey] : undefined;
      if (cached?.length) {
        tierSeqRef.current[mode] += 1;
        setTierLists((prev) => (prev[mode] === cached ? prev : { ...prev, [mode]: cached }));
        setTierErrors((prev) => ({ ...prev, [mode]: null }));
        setTierLoading((prev) => ({ ...prev, [mode]: false }));
        return;
      }
      if (tierFetchingRef.current[cacheKey]) return;

      tierFetchingRef.current[cacheKey] = true;
      const seq = ++tierSeqRef.current[mode];
      setTierLoading((prev) => ({ ...prev, [mode]: true }));
      setTierErrors((prev) => ({ ...prev, [mode]: null }));

      try {
        const data = await aramIpc.getAramTierList(mode);
        if (tierSeqRef.current[mode] === seq) {
          tierCacheRef.current[cacheKey] = data;
          setTierLists((prev) => ({ ...prev, [mode]: data }));
        }
      } catch (err: unknown) {
        if (tierSeqRef.current[mode] === seq) {
          const msg = typeof err === "string" ? err : translate(locale, "aram.fetchTierListError");
          setTierErrors((prev) => ({ ...prev, [mode]: msg }));
        }
      } finally {
        if (tierSeqRef.current[mode] === seq) {
          tierFetchingRef.current[cacheKey] = false;
          setTierLoading((prev) => ({ ...prev, [mode]: false }));
        }
      }
    },
    [locale]
  );

  const resetTierListsState = useCallback(() => {
    tierFetchingRef.current = {};
    tierSeqRef.current.aram += 1;
    tierSeqRef.current.aram_mayhem += 1;
    setTierLists({});
    setTierErrors({});
    setTierLoading({});
  }, []);

  const clearTierListsCache = useCallback(() => {
    tierCacheRef.current = {};
  }, []);

  const retryTierList = useCallback((mode: AramMode) => fetchTierList(mode, true), [fetchTierList]);

  return {
    tierLists,
    tierListsRef,
    tierLoading,
    tierErrors,
    fetchTierList,
    retryTierList,
    resetTierListsState,
    clearTierListsCache,
  };
}
