import { type Dispatch, type SetStateAction, useCallback, useEffect, useRef, useState } from "react";
import type { AppLocale, ChampionBuild } from "../types";
import { translate, type TranslationKey } from "../i18n";

export interface UseTierBuildControllerOptions<TFilters, TTierData, TChampion, TSavedFilters> {
  isActive: boolean;
  patch48hProtection: boolean;
  locale: AppLocale;
  savedFilters?: TSavedFilters;
  defaultFilters: TFilters;
  extractIniFilters: (savedFilters: TSavedFilters) => TFilters;
  buildCacheKey: (filters: TFilters, patch48hProtection: boolean, locale: AppLocale) => string;
  fetchTierList: (filters: TFilters) => Promise<TTierData>;
  fetchChampionBuild: (champion: TChampion, filters: TFilters) => Promise<ChampionBuild>;
  tierErrorKey: TranslationKey;
  buildErrorKey: TranslationKey;
  onPersistFilters?: (filters: TFilters) => void;
  onResetDetailSelections?: () => void;
  onBuildLoaded?: (
    build: ChampionBuild,
    champion: TChampion,
    setSelectedChampion: Dispatch<SetStateAction<TChampion | null>>
  ) => void;
  onClearChampion?: () => void;
}

export interface CommitFiltersOptions {
  persist?: boolean;
  clearTierError?: boolean;
}

/**
 * Shared state, RAM tier-list cache, request-sequence guards, locale-switch invalidation,
 * and stale-build deferral for mode tabs (`useRanked` and `useArena`).
 */
export function useTierBuildController<TFilters, TTierData, TChampion, TSavedFilters>(
  options: UseTierBuildControllerOptions<TFilters, TTierData, TChampion, TSavedFilters>
) {
  const { isActive, patch48hProtection, locale, savedFilters, defaultFilters, tierErrorKey, buildErrorKey } =
    options;
  const callbacksRef = useRef(options);
  callbacksRef.current = options;

  const [filters, setFilters] = useState<TFilters>(() =>
    savedFilters ? options.extractIniFilters(savedFilters) : defaultFilters
  );
  const [tierData, setTierData] = useState<TTierData | null>(null);
  const [tierLoading, setTierLoading] = useState(false);
  const [tierError, setTierError] = useState<string | null>(null);
  const [selectedChampion, setSelectedChampion] = useState<TChampion | null>(null);
  const [championBuild, setChampionBuild] = useState<ChampionBuild | null>(null);
  const [buildLoading, setBuildLoading] = useState(false);
  const [buildError, setBuildError] = useState<string | null>(null);
  const [selectedBuildIndex, setSelectedBuildIndex] = useState<number>(0);
  const [cacheEpoch, setCacheEpoch] = useState(0);

  const tierCacheRef = useRef<Record<string, TTierData>>({});
  const tierSeqRef = useRef(0);
  const buildSeqRef = useRef(0);
  const loadedCacheKeyRef = useRef<string | null>(null);
  const staleBuildRef = useRef(false);
  const prevLocaleRef = useRef<AppLocale>(locale);
  const hydratedIniRef = useRef(Boolean(savedFilters));
  const latestRef = useRef({ isActive, selectedChampion, filters, tierData, championBuild });
  latestRef.current = { isActive, selectedChampion, filters, tierData, championBuild };

  const resetBuildState = useCallback(() => {
    setChampionBuild(null);
    setBuildError(null);
    setBuildLoading(false);
  }, []);

  const commitFilters = useCallback(
    (next: TFilters, { persist = true, clearTierError = false }: CommitFiltersOptions = {}): TFilters => {
      latestRef.current.filters = next;
      setFilters(next);
      if (clearTierError) setTierError(null);
      setSelectedBuildIndex(0);
      callbacksRef.current.onResetDetailSelections?.();
      if (persist) callbacksRef.current.onPersistFilters?.(next);
      return next;
    },
    []
  );

  useEffect(() => {
    if (hydratedIniRef.current || !savedFilters) return;
    hydratedIniRef.current = true;
    commitFilters(callbacksRef.current.extractIniFilters(savedFilters), { persist: false });
  }, [savedFilters, commitFilters]);

  const fetchTierList = useCallback(
    async (targetFilters: TFilters, force = false) => {
      const cacheKey = callbacksRef.current.buildCacheKey(targetFilters, patch48hProtection, locale);
      if (!force && tierCacheRef.current[cacheKey]) {
        tierSeqRef.current += 1;
        loadedCacheKeyRef.current = cacheKey;
        setTierData(tierCacheRef.current[cacheKey]);
        setTierError(null);
        setTierLoading(false);
        return;
      }

      const seq = ++tierSeqRef.current;
      loadedCacheKeyRef.current = cacheKey;
      setTierLoading(true);
      setTierError(null);
      try {
        const res = await callbacksRef.current.fetchTierList(targetFilters);
        if (tierSeqRef.current === seq) {
          tierCacheRef.current[cacheKey] = res;
          setTierData(res);
        }
      } catch (err: unknown) {
        if (tierSeqRef.current === seq) {
          loadedCacheKeyRef.current = null;
          setTierError(typeof err === "string" ? err : translate(locale, tierErrorKey));
        }
      } finally {
        if (tierSeqRef.current === seq) setTierLoading(false);
      }
    },
    [patch48hProtection, locale, tierErrorKey]
  );

  const fetchChampionBuild = useCallback(
    async (champion: TChampion, targetFilters: TFilters) => {
      staleBuildRef.current = false;
      const seq = ++buildSeqRef.current;
      setBuildLoading(true);
      setBuildError(null);
      try {
        const build = await callbacksRef.current.fetchChampionBuild(champion, targetFilters);
        if (buildSeqRef.current === seq) {
          setChampionBuild(build);
          callbacksRef.current.onBuildLoaded?.(build, champion, setSelectedChampion);
        }
      } catch (err: unknown) {
        if (buildSeqRef.current === seq) {
          setBuildError(typeof err === "string" ? err : translate(locale, buildErrorKey));
        }
      } finally {
        if (buildSeqRef.current === seq) setBuildLoading(false);
      }
    },
    [locale, buildErrorKey]
  );

  useEffect(() => {
    if (prevLocaleRef.current === locale) return;
    prevLocaleRef.current = locale;
    setTierError(null);
    const { isActive: active, selectedChampion: sc, filters: f } = latestRef.current;
    if (!sc) return;
    if (active) void fetchChampionBuild(sc, f);
    else {
      buildSeqRef.current += 1;
      staleBuildRef.current = true;
      setBuildLoading(false);
    }
  }, [locale, fetchChampionBuild]);

  useEffect(() => {
    if (!isActive) return;
    const key = callbacksRef.current.buildCacheKey(filters, patch48hProtection, locale);
    if (loadedCacheKeyRef.current !== key && !tierError) void fetchTierList(filters);
    if (staleBuildRef.current && latestRef.current.selectedChampion) {
      staleBuildRef.current = false;
      void fetchChampionBuild(latestRef.current.selectedChampion, filters);
    }
  }, [isActive, filters, patch48hProtection, locale, tierError, cacheEpoch, fetchTierList, fetchChampionBuild]);

  const selectChampion = useCallback(
    (entry: TChampion, targetFilters?: TFilters) => {
      latestRef.current.selectedChampion = entry;
      setSelectedChampion(entry);
      setChampionBuild(null);
      setBuildError(null);
      setSelectedBuildIndex(0);
      callbacksRef.current.onResetDetailSelections?.();
      void fetchChampionBuild(entry, targetFilters ?? latestRef.current.filters);
    },
    [fetchChampionBuild]
  );

  const clearSelectedChampion = useCallback(() => {
    buildSeqRef.current += 1;
    staleBuildRef.current = false;
    latestRef.current.selectedChampion = null;
    callbacksRef.current.onClearChampion?.();
    setSelectedChampion(null);
    resetBuildState();
  }, [resetBuildState]);

  const invalidateCache = useCallback(() => {
    tierCacheRef.current = {};
    loadedCacheKeyRef.current = null;
    tierSeqRef.current += 1;
    buildSeqRef.current += 1;
    staleBuildRef.current = Boolean(latestRef.current.selectedChampion);
    setTierData(null);
    setTierError(null);
    setTierLoading(false);
    resetBuildState();
    setCacheEpoch((prev) => prev + 1);
  }, [resetBuildState]);

  const retryTierList = useCallback(() => fetchTierList(filters, true), [filters, fetchTierList]);

  const retryChampionBuild = useCallback(() => {
    if (selectedChampion) void fetchChampionBuild(selectedChampion, filters);
  }, [selectedChampion, filters, fetchChampionBuild]);

  const handlePatchProtectionChange = useCallback(
    (nextFilters: TFilters) => {
      commitFilters(nextFilters, { persist: true, clearTierError: true });
      loadedCacheKeyRef.current = null;
      if (!isActive) {
        staleBuildRef.current = Boolean(latestRef.current.selectedChampion);
        return;
      }
      void fetchTierList(nextFilters, true);
      if (latestRef.current.selectedChampion) {
        void fetchChampionBuild(latestRef.current.selectedChampion, nextFilters);
      }
    },
    [commitFilters, isActive, fetchTierList, fetchChampionBuild]
  );

  return {
    filters, tierData, tierLoading, tierError, selectedChampion, championBuild, buildLoading, buildError,
    selectedBuildIndex, setSelectedBuildIndex, setSelectedChampion, latestRef, commitFilters,
    selectChampion, clearSelectedChampion, fetchChampionBuild, retryTierList, retryChampionBuild,
    handlePatchProtectionChange, invalidateCache,
  };
}
