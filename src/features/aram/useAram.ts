import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppLocale, AramAugmentEntry, AramChampionRank, AramMode, FlashKeyPreference } from "../../types";
import { aramIpc } from "../../services/ipc";
import { translate } from "../../i18n";
import { buildAramChampionCacheKey, buildAramTierCacheKey, UseAramPersistenceOptions } from "./aramStorage";
import { useAramBuilds } from "./useAramBuilds";

export * from "./aramStorage";

export function useAram(
  isActive: boolean,
  currentChampionId: number | null,
  locale: AppLocale = "pt_BR",
  persistence?: UseAramPersistenceOptions,
  flashKey: FlashKeyPreference = "D"
) {
  const onNavigationPatch = persistence?.onNavigationPatch;
  const [savedMode, setSavedMode] = useState<AramMode | null>(() => persistence?.savedAramMode ?? null);
  const [showChooser, setShowChooser] = useState<boolean>(() => (persistence?.savedAramMode ?? null) === null);
  const [tierLists, setTierLists] = useState<Partial<Record<AramMode, AramChampionRank[]>>>({});
  const [tierLoading, setTierLoading] = useState<Partial<Record<AramMode, boolean>>>({});
  const [tierErrors, setTierErrors] = useState<Partial<Record<AramMode, string | null>>>({});
  const [selectedChampionKey, setSelectedChampionKey] = useState<string | null>(() => persistence?.savedLastChampion ?? null);
  const [augmentsByChampion, setAugmentsByChampion] = useState<Record<string, AramAugmentEntry[]>>({});
  const [augmentsLoading, setAugmentsLoading] = useState(false);
  const [augmentsError, setAugmentsError] = useState<string | null>(null);

  const tierCacheRef = useRef<Record<string, AramChampionRank[]>>({});
  const tierFetchingRef = useRef<Record<string, boolean>>({});
  const tierSeqRef = useRef<Record<AramMode, number>>({ aram: 0, aram_mayhem: 0 });
  const augmentsCacheRef = useRef<Record<string, AramAugmentEntry[]>>({});
  const augmentsSeqRef = useRef(0);
  const staleAugmentsRef = useRef(false);
  const wasMayhemVisibleRef = useRef(false);
  const lastAutoChampionIdRef = useRef<number | null>(null);
  const prevLocaleRef = useRef<AppLocale>(locale);
  const selectedChampionKeyRef = useRef<string | null>(selectedChampionKey);
  selectedChampionKeyRef.current = selectedChampionKey;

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

  const fetchAugmentsForChampion = useCallback(
    async (championKey: string, force = false, persistSelection = true) => {
      const normalizedKey = championKey.trim().toLowerCase();
      if (!normalizedKey) return;

      setSelectedChampionKey(normalizedKey);
      setAugmentsError(null);
      if (persistSelection) onNavigationPatch?.({ aramMayhemLastChampion: normalizedKey });

      const cacheKey = buildAramChampionCacheKey(normalizedKey, locale);
      const cached = !force ? augmentsCacheRef.current[cacheKey] : undefined;
      if (cached) {
        augmentsSeqRef.current += 1;
        staleAugmentsRef.current = false;
        setAugmentsByChampion((prev) =>
          prev[normalizedKey] === cached ? prev : { ...prev, [normalizedKey]: cached }
        );
        setAugmentsLoading(false);
        return;
      }

      staleAugmentsRef.current = false;
      const seq = ++augmentsSeqRef.current;
      setAugmentsLoading(true);

      try {
        const data = await aramIpc.getAramMayhemAugments(normalizedKey);
        if (augmentsSeqRef.current === seq) {
          augmentsCacheRef.current[cacheKey] = data;
          setAugmentsByChampion((prev) => ({ ...prev, [normalizedKey]: data }));
        }
      } catch (err: unknown) {
        if (augmentsSeqRef.current === seq) {
          const msg = typeof err === "string" ? err : translate(locale, "aram.fetchAugmentsError");
          setAugmentsError(msg);
        }
      } finally {
        if (augmentsSeqRef.current === seq) setAugmentsLoading(false);
      }
    },
    [locale, onNavigationPatch]
  );

  useEffect(() => {
    if (persistence?.savedAramMode !== undefined) {
      const mode = persistence.savedAramMode ?? null;
      setSavedMode(mode);
      setShowChooser(mode === null);
    }
    if (persistence?.savedLastChampion && !selectedChampionKeyRef.current) {
      fetchAugmentsForChampion(persistence.savedLastChampion, false, false);
    }
  }, [persistence?.savedAramMode, persistence?.savedLastChampion, fetchAugmentsForChampion]);

  const resetLoadedState = useCallback(() => {
    tierFetchingRef.current = {};
    tierSeqRef.current.aram += 1;
    tierSeqRef.current.aram_mayhem += 1;
    augmentsSeqRef.current += 1;
    setTierLists({});
    setTierErrors({});
    setTierLoading({});
    setAugmentsByChampion({});
    setAugmentsError(null);
    setAugmentsLoading(false);
  }, []);

  useEffect(() => {
    if (prevLocaleRef.current === locale) return;
    prevLocaleRef.current = locale;
    resetLoadedState();
    if (selectedChampionKeyRef.current) {
      void fetchAugmentsForChampion(selectedChampionKeyRef.current, false, false);
    }
  }, [locale, fetchAugmentsForChampion, resetLoadedState]);

  useEffect(() => {
    if (!isActive || showChooser || !savedMode) return;
    if (!tierLists[savedMode] && !tierLoading[savedMode] && !tierErrors[savedMode]) {
      fetchTierList(savedMode);
    }
    if (savedMode === "aram_mayhem" && staleAugmentsRef.current && selectedChampionKey) {
      staleAugmentsRef.current = false;
      void fetchAugmentsForChampion(selectedChampionKey, true, false);
    }
  }, [isActive, showChooser, savedMode, tierLists, tierLoading, tierErrors, selectedChampionKey, fetchTierList, fetchAugmentsForChampion]);

  useEffect(() => {
    const isMayhemVisible = isActive && !showChooser && savedMode === "aram_mayhem";
    if (!isMayhemVisible) {
      wasMayhemVisibleRef.current = false;
      return;
    }

    const mayhemList = tierLists.aram_mayhem;
    if (!mayhemList || mayhemList.length === 0) return;

    const justEnteredMayhem = !wasMayhemVisibleRef.current;
    const championChanged = currentChampionId !== lastAutoChampionIdRef.current;
    wasMayhemVisibleRef.current = true;

    if (currentChampionId !== null && (justEnteredMayhem || championChanged)) {
      const matched = mayhemList.find((c) => c.id === currentChampionId);
      if (matched) {
        lastAutoChampionIdRef.current = currentChampionId;
        fetchAugmentsForChampion(matched.key);
      }
    }
  }, [isActive, showChooser, savedMode, tierLists.aram_mayhem, currentChampionId, fetchAugmentsForChampion]);

  const selectedMayhemChampion = useMemo(() => {
    if (!selectedChampionKey) return null;
    return (tierLists.aram_mayhem ?? []).find((c) => c.key === selectedChampionKey) ?? null;
  }, [tierLists.aram_mayhem, selectedChampionKey]);

  const builds = useAramBuilds({ isActive, savedMode, showChooser, selectedMayhemChampion, flashKey, locale });

  const clearSelectedClassicChampion = builds.clearSelectedClassicChampion;

  const handleAramDockClick = useCallback(
    (wasAlreadyOnAram: boolean) => {
      if (!wasAlreadyOnAram || savedMode === null) {
        setShowChooser(!wasAlreadyOnAram ? savedMode === null : true);
      } else {
        setShowChooser((prev) => !prev);
      }
    },
    [savedMode]
  );

  const selectMode = useCallback(
    (mode: AramMode) => {
      onNavigationPatch?.({ savedAramMode: mode });
      clearSelectedClassicChampion();
      setSavedMode(mode);
      setShowChooser(false);
    },
    [onNavigationPatch, clearSelectedClassicChampion]
  );

  const invalidateBuildsCache = builds.invalidateBuildsCache;
  const invalidateCache = useCallback(() => {
    tierCacheRef.current = {};
    augmentsCacheRef.current = {};
    staleAugmentsRef.current = Boolean(selectedChampionKeyRef.current);
    resetLoadedState();
    invalidateBuildsCache();
  }, [invalidateBuildsCache, resetLoadedState]);

  const retryTierList = useCallback((mode: AramMode) => fetchTierList(mode, true), [fetchTierList]);

  const retryAugments = useCallback(() => {
    if (selectedChampionKey) fetchAugmentsForChampion(selectedChampionKey, true, false);
  }, [selectedChampionKey, fetchAugmentsForChampion]);

  return {
    savedMode, showChooser, tierLists, tierLoading, tierErrors, selectedChampionKey,
    augmentsByChampion, augmentsLoading, augmentsError, handleAramDockClick, selectMode,
    selectChampion: fetchAugmentsForChampion, retryTierList, retryAugments, invalidateCache, ...builds,
  };
}
