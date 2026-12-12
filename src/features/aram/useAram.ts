import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppLocale, AramAugmentEntry, AramMode, FlashKeyPreference } from "../../types";
import type { ChampionShortcutTarget } from "../../utils/championRouting";
import { aramIpc } from "../../services/ipc";
import { translate } from "../../i18n";
import {
  buildAramChampionCacheKey, hasTopTierAugments, resolveAramShortcutEntry, UseAramPersistenceOptions,
} from "./aramStorage";
import { useAramBuilds } from "./useAramBuilds";
import { useAramTierLists } from "./useAramTierLists";

export * from "./aramStorage";

export function useAram(
  isActive: boolean,
  currentChampionId: number | null,
  locale: AppLocale = "pt_BR",
  persistence?: UseAramPersistenceOptions,
  flashKey: FlashKeyPreference = "D"
) {
  const onNavigationPatch = persistence?.onNavigationPatch;
  const initialMode = persistence?.savedAramMode ?? null;
  const initialLastChampion = persistence?.savedLastChampion?.trim().toLowerCase() || null;
  const [savedMode, setSavedMode] = useState<AramMode | null>(initialMode);
  const [showChooser, setShowChooser] = useState<boolean>(initialMode === null);
  const [selectedChampionKey, setSelectedChampionKey] = useState<string | null>(initialLastChampion);
  const [augmentsByChampion, setAugmentsByChampion] = useState<Record<string, AramAugmentEntry[]>>({});
  const [augmentsLoading, setAugmentsLoading] = useState(false);
  const [augmentsError, setAugmentsError] = useState<string | null>(null);

  const {
    tierLists, tierListsRef, tierLoading, tierErrors,
    fetchTierList, retryTierList, resetTierListsState, clearTierListsCache,
  } = useAramTierLists(locale);

  const augmentsCacheRef = useRef<Record<string, AramAugmentEntry[]>>({});
  const augmentsSeqRef = useRef(0);
  const staleAugmentsRef = useRef(false);
  const hydratedIniRef = useRef(Boolean(initialMode || initialLastChampion));
  const wasMayhemVisibleRef = useRef(false);
  const lastAutoChampionIdRef = useRef<number | null>(null);
  const pendingMayhemShortcutIdRef = useRef<number | null>(null);
  const suppressAutoSelectRef = useRef(false);
  const prevLocaleRef = useRef<AppLocale>(locale);
  const selectedChampionKeyRef = useRef<string | null>(selectedChampionKey);
  selectedChampionKeyRef.current = selectedChampionKey;

  const fetchAugmentsForChampion = useCallback(
    async (championKey: string, force = false, persistSelection = true) => {
      const normalizedKey = championKey.trim().toLowerCase();
      if (!normalizedKey) return;

      setSelectedChampionKey(normalizedKey);
      setAugmentsError(null);
      if (persistSelection) onNavigationPatch?.({ aramMayhemLastChampion: normalizedKey });

      const cacheKey = buildAramChampionCacheKey(normalizedKey, locale);
      const cachedEntry = !force ? augmentsCacheRef.current[cacheKey] : undefined;
      const cached = cachedEntry && hasTopTierAugments(cachedEntry) ? cachedEntry : undefined;
      if (cachedEntry && !cached) delete augmentsCacheRef.current[cacheKey];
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
          if (hasTopTierAugments(data)) augmentsCacheRef.current[cacheKey] = data;
          else delete augmentsCacheRef.current[cacheKey];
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
    const mode = persistence?.savedAramMode ?? null;
    const lastChampion = persistence?.savedLastChampion?.trim().toLowerCase() || null;
    if (hydratedIniRef.current || (!mode && !lastChampion)) return;
    hydratedIniRef.current = true;
    if (mode) { setSavedMode(mode); setShowChooser(false); }
    if (lastChampion && !selectedChampionKeyRef.current && pendingMayhemShortcutIdRef.current === null) {
      setSelectedChampionKey(lastChampion);
    }
  }, [persistence?.savedAramMode, persistence?.savedLastChampion]);

  const resetLoadedState = useCallback(() => {
    resetTierListsState();
    augmentsSeqRef.current += 1;
    setAugmentsByChampion({});
    setAugmentsError(null);
    setAugmentsLoading(false);
  }, [resetTierListsState]);

  useEffect(() => {
    if (prevLocaleRef.current === locale) return;
    prevLocaleRef.current = locale;
    resetLoadedState();
  }, [locale, resetLoadedState]);

  useEffect(() => {
    if (!isActive || showChooser || !savedMode) return;
    if (!tierLists[savedMode] && !tierLoading[savedMode] && !tierErrors[savedMode]) fetchTierList(savedMode);
    if (
      savedMode === "aram_mayhem" && selectedChampionKey &&
      (staleAugmentsRef.current || (!augmentsByChampion[selectedChampionKey] && !augmentsLoading && !augmentsError))
    ) {
      const force = staleAugmentsRef.current;
      staleAugmentsRef.current = false;
      void fetchAugmentsForChampion(selectedChampionKey, force, false);
    }
  }, [isActive, showChooser, savedMode, tierLists, tierLoading, tierErrors, selectedChampionKey, augmentsByChampion, augmentsLoading, augmentsError, fetchTierList, fetchAugmentsForChampion]);

  useEffect(() => {
    const isMayhemVisible = isActive && !showChooser && savedMode === "aram_mayhem";
    if (!isMayhemVisible) { wasMayhemVisibleRef.current = false; return; }

    const mayhemList = tierLists.aram_mayhem;
    if (!mayhemList || mayhemList.length === 0) return;

    const pendingId = pendingMayhemShortcutIdRef.current;
    if (pendingId !== null) {
      pendingMayhemShortcutIdRef.current = null;
      suppressAutoSelectRef.current = false;
      wasMayhemVisibleRef.current = true;
      const shortcutMatch = mayhemList.find((c) => c.id === pendingId);
      fetchAugmentsForChampion(shortcutMatch ? shortcutMatch.key : String(pendingId), false, Boolean(shortcutMatch));
      return;
    }

    const justEnteredMayhem = !wasMayhemVisibleRef.current;
    const championChanged = currentChampionId !== lastAutoChampionIdRef.current;
    wasMayhemVisibleRef.current = true;

    if (justEnteredMayhem && suppressAutoSelectRef.current) {
      suppressAutoSelectRef.current = false;
      return;
    }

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

  const { selectClassicChampion, clearSelectedClassicChampion, invalidateBuildsCache } = builds;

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
      hydratedIniRef.current = true;
      onNavigationPatch?.({ savedAramMode: mode });
      clearSelectedClassicChampion();
      setSavedMode(mode);
      setShowChooser(false);
    },
    [onNavigationPatch, clearSelectedClassicChampion]
  );

  const openChampionShortcut = useCallback(
    (shortcut: ChampionShortcutTarget, mode: AramMode) => {
      hydratedIniRef.current = true;
      onNavigationPatch?.({ savedAramMode: mode });
      setSavedMode(mode);
      setShowChooser(false);
      if (mode === "aram") {
        pendingMayhemShortcutIdRef.current = null;
        suppressAutoSelectRef.current = false;
        selectClassicChampion(resolveAramShortcutEntry(shortcut, tierListsRef.current.aram));
        return;
      }

      clearSelectedClassicChampion();
      suppressAutoSelectRef.current = true;
      const matched = tierListsRef.current.aram_mayhem?.find((c) => c.id === shortcut.championId);
      if (matched) {
        pendingMayhemShortcutIdRef.current = null;
        fetchAugmentsForChampion(matched.key);
      } else {
        pendingMayhemShortcutIdRef.current = shortcut.championId;
        setSelectedChampionKey(null);
        setAugmentsError(null);
      }
    },
    [onNavigationPatch, selectClassicChampion, clearSelectedClassicChampion, fetchAugmentsForChampion, tierListsRef]
  );

  const invalidateCache = useCallback(() => {
    clearTierListsCache();
    augmentsCacheRef.current = {};
    staleAugmentsRef.current = Boolean(selectedChampionKeyRef.current);
    resetLoadedState();
    invalidateBuildsCache();
  }, [clearTierListsCache, invalidateBuildsCache, resetLoadedState]);

  const retryAugments = useCallback(() => {
    if (selectedChampionKey) fetchAugmentsForChampion(selectedChampionKey, true, false);
  }, [selectedChampionKey, fetchAugmentsForChampion]);

  return {
    savedMode, showChooser, tierLists, tierLoading, tierErrors, selectedChampionKey,
    augmentsByChampion, augmentsLoading, augmentsError, handleAramDockClick, selectMode,
    openChampionShortcut, selectChampion: fetchAugmentsForChampion, retryTierList, retryAugments,
    invalidateCache, ...builds,
  };
}
