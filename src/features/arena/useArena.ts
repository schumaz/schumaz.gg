import { useCallback, useEffect, useRef, useState } from "react";
import type { AppLocale, ArenaChampionEntry, ArenaTierListResponse, ChampionBuild } from "../../types";
import type { ChampionShortcutTarget } from "../../utils/championRouting";
import { arenaIpc } from "../../services/ipc";
import { translate } from "../../i18n";
import {
  ArenaFilters,
  DEFAULT_ARENA_FILTERS,
  UseArenaPersistenceOptions,
  buildArenaCacheKey,
  extractIniArenaFilters,
  resolveArenaShortcutEntry,
  synergyToArenaChampionEntry,
} from "./arenaStorage";

export * from "./arenaStorage";

/**
 * State and IPC controller for the Arena (`CHERRY`) Tier List and Champion Detail tab.
 */
export function useArena(
  isActive: boolean,
  patch48hProtection: boolean,
  locale: AppLocale = "pt_BR",
  persistence?: UseArenaPersistenceOptions
) {
  const onNavigationPatch = persistence?.onNavigationPatch;
  const [filters, setFilters] = useState<ArenaFilters>(() =>
    persistence?.savedFilters ? extractIniArenaFilters(persistence.savedFilters) : DEFAULT_ARENA_FILTERS
  );
  const [tierData, setTierData] = useState<ArenaTierListResponse | null>(null);
  const [tierLoading, setTierLoading] = useState(false);
  const [tierError, setTierError] = useState<string | null>(null);
  const [selectedChampion, setSelectedChampion] = useState<ArenaChampionEntry | null>(null);
  const [championBuild, setChampionBuild] = useState<ChampionBuild | null>(null);
  const [buildLoading, setBuildLoading] = useState(false);
  const [buildError, setBuildError] = useState<string | null>(null);
  const [selectedBuildIndex, setSelectedBuildIndex] = useState<number>(0);

  const tierCacheRef = useRef<Record<string, ArenaTierListResponse>>({});
  const tierSeqRef = useRef(0);
  const buildSeqRef = useRef(0);
  const loadedCacheKeyRef = useRef<string | null>(null);
  const staleBuildRef = useRef(false);
  const prevLocaleRef = useRef<AppLocale>(locale);
  const hydratedIniRef = useRef(Boolean(persistence?.savedFilters));
  const latestRef = useRef({ isActive, selectedChampion, filters, tierData, championBuild });
  latestRef.current = { isActive, selectedChampion, filters, tierData, championBuild };

  const applyPatchFilter = useCallback(
    (rawPatch: string): ArenaFilters => {
      const next: ArenaFilters = { patch: rawPatch.trim() || null };
      latestRef.current.filters = next;
      onNavigationPatch?.({ arenaFilterPatch: next.patch ?? "" });
      setFilters(next);
      setTierError(null);
      setSelectedBuildIndex(0);
      return next;
    },
    [onNavigationPatch]
  );

  useEffect(() => {
    if (hydratedIniRef.current || !persistence?.savedFilters) return;
    hydratedIniRef.current = true;
    setFilters(extractIniArenaFilters(persistence.savedFilters));
  }, [persistence?.savedFilters]);

  const fetchTierList = useCallback(
    async (targetFilters: ArenaFilters, force = false) => {
      const cacheKey = buildArenaCacheKey(targetFilters, patch48hProtection, locale);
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
        const res = await arenaIpc.getArenaTierList(targetFilters.patch);
        if (tierSeqRef.current === seq) {
          tierCacheRef.current[cacheKey] = res;
          setTierData(res);
        }
      } catch (err: unknown) {
        if (tierSeqRef.current === seq) {
          loadedCacheKeyRef.current = null;
          setTierError(typeof err === "string" ? err : translate(locale, "arenaTab.fetchTierListError"));
        }
      } finally {
        if (tierSeqRef.current === seq) setTierLoading(false);
      }
    },
    [patch48hProtection, locale]
  );

  const fetchChampionBuild = useCallback(
    async (champion: ArenaChampionEntry, targetFilters: ArenaFilters) => {
      staleBuildRef.current = false;
      const seq = ++buildSeqRef.current;
      setBuildLoading(true);
      setBuildError(null);
      try {
        const build = await arenaIpc.getArenaChampionBuild(champion.id, targetFilters.patch);
        if (buildSeqRef.current === seq) {
          setChampionBuild(build);
        }
      } catch (err: unknown) {
        if (buildSeqRef.current === seq) {
          setBuildError(
            typeof err === "string" ? err : translate(locale, "arenaTab.fetchBuildError")
          );
        }
      } finally {
        if (buildSeqRef.current === seq) setBuildLoading(false);
      }
    },
    [locale]
  );

  useEffect(() => {
    if (prevLocaleRef.current === locale) return;
    prevLocaleRef.current = locale;
    setTierError(null);
    const { isActive: active, selectedChampion: sc, filters: f } = latestRef.current;
    if (!sc) return;
    if (active) void fetchChampionBuild(sc, f);
    else { buildSeqRef.current += 1; staleBuildRef.current = true; setBuildLoading(false); }
  }, [locale, fetchChampionBuild]);

  useEffect(() => {
    if (!isActive) return;
    const key = buildArenaCacheKey(filters, patch48hProtection, locale);
    if (loadedCacheKeyRef.current !== key && !tierError) {
      void fetchTierList(filters);
    }
    if (staleBuildRef.current && latestRef.current.selectedChampion) {
      staleBuildRef.current = false;
      void fetchChampionBuild(latestRef.current.selectedChampion, filters);
    }
  }, [isActive, filters, patch48hProtection, locale, tierError, fetchTierList, fetchChampionBuild]);

  const handlePatchChange = useCallback((value: string) => { applyPatchFilter(value); }, [applyPatchFilter]);

  const selectChampion = useCallback(
    (entry: ArenaChampionEntry) => {
      setSelectedChampion(entry);
      setChampionBuild(null);
      setBuildError(null);
      setSelectedBuildIndex(0);
      void fetchChampionBuild(entry, latestRef.current.filters);
    },
    [fetchChampionBuild]
  );

  const openChampionShortcut = useCallback(
    (shortcut: ChampionShortcutTarget) => {
      selectChampion(resolveArenaShortcutEntry(shortcut, latestRef.current.tierData));
    },
    [selectChampion]
  );

  const selectChampionById = useCallback(
    (championId: number) => {
      const fromTierList = latestRef.current.tierData?.champions.find((c) => c.id === championId);
      if (fromTierList) {
        selectChampion(fromTierList);
        return;
      }

      const fromSynergy = latestRef.current.championBuild?.arena_synergies?.find(
        (syn) => syn.champion_id === championId
      );
      if (fromSynergy) {
        selectChampion(synergyToArenaChampionEntry(fromSynergy));
      }
    },
    [selectChampion]
  );

  const handleDetailFilterChange = useCallback(
    (filterType: "position" | "tier" | "region" | "patch", value: string) => {
      if (filterType !== "patch") return;
      const nextFilters = applyPatchFilter(value);
      if (latestRef.current.selectedChampion) {
        void fetchChampionBuild(latestRef.current.selectedChampion, nextFilters);
      }
    },
    [applyPatchFilter, fetchChampionBuild]
  );

  const clearSelectedChampion = useCallback(() => {
    buildSeqRef.current += 1;
    staleBuildRef.current = false;
    setSelectedChampion(null);
    setChampionBuild(null);
    setBuildError(null);
    setBuildLoading(false);
  }, []);

  const invalidateCache = useCallback(() => {
    tierCacheRef.current = {};
    loadedCacheKeyRef.current = null;
    tierSeqRef.current += 1;
    buildSeqRef.current += 1;
    staleBuildRef.current = Boolean(latestRef.current.selectedChampion);
    setTierData(null);
    setTierError(null);
    setTierLoading(false);
    setChampionBuild(null);
    setBuildError(null);
    setBuildLoading(false);
  }, []);

  const retryTierList = useCallback(() => fetchTierList(filters, true), [filters, fetchTierList]);

  const retryChampionBuild = useCallback(() => {
    if (selectedChampion) {
      void fetchChampionBuild(selectedChampion, filters);
    }
  }, [selectedChampion, filters, fetchChampionBuild]);

  const handlePatchProtectionChange = useCallback(() => {
    const nextFilters = applyPatchFilter("");
    loadedCacheKeyRef.current = null;
    if (isActive) {
      void fetchTierList(nextFilters, true);
      if (latestRef.current.selectedChampion) {
        void fetchChampionBuild(latestRef.current.selectedChampion, nextFilters);
      }
    } else {
      staleBuildRef.current = Boolean(latestRef.current.selectedChampion);
    }
  }, [applyPatchFilter, isActive, fetchTierList, fetchChampionBuild]);

  return {
    filters, tierData, tierLoading, tierError, selectedChampion, championBuild, buildLoading, buildError,
    selectedBuildIndex, setSelectedBuildIndex, handlePatchChange, handleDetailFilterChange, selectChampion,
    openChampionShortcut, selectChampionById, clearSelectedChampion, retryTierList, retryChampionBuild,
    handlePatchProtectionChange, invalidateCache,
  };
}
