import { useCallback, useMemo, useRef, useState } from "react";
import {
  AppLocale,
  FlashKeyPreference,
  RankedChampionEntry,
  RankedLane,
  RankedTierListResponse,
} from "../../types";
import { rankedIpc } from "../../services/ipc";
import { useTierBuildController } from "../../hooks/useTierBuildController";
import {
  applyTierListFilterChange,
  buildRankedCacheKey,
  computeNextDetailRankedFilters,
  DEFAULT_RANKED_FILTERS,
  extractIniRankedFilters,
  extractValidRankedLane,
  RankedChampionShortcut,
  RankedFilters,
  resolveRankedMatchupEntry,
  resolveRankedShortcutEntry,
  UseRankedPersistenceOptions,
} from "./rankedStorage";
import { computeOrderedSpells } from "../../utils/spells";

export * from "./rankedStorage";

/**
 * State and IPC controller for the Ranked Solo/Duo Tier List and Champion Detail tab.
 */
export function useRanked(
  isActive: boolean,
  flashKey: FlashKeyPreference,
  patch48hProtection: boolean,
  locale: AppLocale = "pt_BR",
  persistence?: UseRankedPersistenceOptions
) {
  const onNavigationPatch = persistence?.onNavigationPatch;
  const [selectedRunePageIndex, setSelectedRunePageIndex] = useState<number>(0);
  const [selectedSpellPairIndex, setSelectedSpellPairIndex] = useState<number>(0);
  const autoLaneRef = useRef(false);

  const {
    filters,
    tierData,
    tierLoading,
    tierError,
    selectedChampion,
    championBuild,
    buildLoading,
    buildError,
    selectedBuildIndex,
    setSelectedBuildIndex,
    setSelectedChampion,
    latestRef,
    commitFilters,
    selectChampion: selectChampionRaw,
    clearSelectedChampion,
    fetchChampionBuild,
    retryTierList,
    retryChampionBuild,
    handlePatchProtectionChange: triggerPatchProtectionChange,
    invalidateCache,
  } = useTierBuildController<
    RankedFilters,
    RankedTierListResponse,
    RankedChampionEntry,
    NonNullable<UseRankedPersistenceOptions["savedFilters"]>
  >({
    isActive,
    patch48hProtection,
    locale,
    savedFilters: persistence?.savedFilters,
    defaultFilters: DEFAULT_RANKED_FILTERS,
    extractIniFilters: extractIniRankedFilters,
    buildCacheKey: buildRankedCacheKey,
    fetchTierList: (targetFilters) =>
      rankedIpc.getRankedTierList(targetFilters.region, targetFilters.tier, targetFilters.patch),
    fetchChampionBuild: (champion, targetFilters) =>
      rankedIpc.getRankedChampionBuild(
        champion.id,
        autoLaneRef.current ? null : champion.lane,
        targetFilters.tier,
        targetFilters.region,
        targetFilters.patch
      ),
    tierErrorKey: "ranked.fetchTierListError",
    buildErrorKey: "ranked.fetchBuildError",
    onPersistFilters: (next) =>
      onNavigationPatch?.({
        rankedFilterRegion: next.region,
        rankedFilterTier: next.tier,
        rankedFilterPatch: next.patch ?? "",
      }),
    onResetDetailSelections: () => {
      setSelectedRunePageIndex(0);
      setSelectedSpellPairIndex(0);
    },
    onBuildLoaded: (build, champion, updateSelectedChampion) => {
      if (!autoLaneRef.current) return;
      const resolved = extractValidRankedLane(build.active_position);
      if (resolved) {
        autoLaneRef.current = false;
        updateSelectedChampion((prev) => (prev && prev.id === champion.id ? { ...prev, lane: resolved } : prev));
      }
    },
    onClearChampion: () => {
      autoLaneRef.current = false;
    },
  });

  const handleTierListFilterChange = useCallback(
    (filterType: "position" | "tier" | "region" | "patch", value: string) => {
      commitFilters(applyTierListFilterChange(latestRef.current.filters, filterType, value), {
        persist: filterType !== "position",
        clearTierError: filterType !== "position",
      });
    },
    [commitFilters, latestRef]
  );

  const openChampionWithLane = useCallback(
    (entry: RankedChampionEntry, positionOverride: RankedLane | null, targetFilters: RankedFilters) => {
      autoLaneRef.current = positionOverride === null;
      selectChampionRaw(entry, targetFilters);
    },
    [selectChampionRaw]
  );

  const selectChampion = useCallback(
    (entry: RankedChampionEntry) => openChampionWithLane(entry, entry.lane, latestRef.current.filters),
    [openChampionWithLane, latestRef]
  );

  const openChampionShortcut = useCallback(
    (shortcut: RankedChampionShortcut) => {
      const { entry, positionOverride } = resolveRankedShortcutEntry(shortcut, latestRef.current.tierData);
      openChampionWithLane(entry, positionOverride, latestRef.current.filters);
    },
    [openChampionWithLane, latestRef]
  );

  const selectChampionById = useCallback(
    (championId: number) => {
      const { tierData: td, championBuild: cb, selectedChampion: sc, filters: f } = latestRef.current;
      const entry = resolveRankedMatchupEntry(championId, td, cb, sc, f);
      if (entry) selectChampion(entry);
    },
    [selectChampion, latestRef]
  );

  const handleDetailFilterChange = useCallback(
    (filterType: "position" | "tier" | "region" | "patch", value: string) => {
      if (filterType === "position") autoLaneRef.current = false;
      const { selectedChampion: currentChamp, championBuild: currentBuild, filters: currentFilters } =
        latestRef.current;
      const { nextFilters, nextLane } = computeNextDetailRankedFilters(
        currentFilters,
        currentBuild,
        currentChamp,
        filterType,
        value
      );
      commitFilters(nextFilters, { persist: filterType !== "position", clearTierError: true });
      if (currentChamp) {
        const updatedChamp = nextLane !== currentChamp.lane ? { ...currentChamp, lane: nextLane } : currentChamp;
        setSelectedChampion(updatedChamp);
        void fetchChampionBuild(updatedChamp, nextFilters);
      }
    },
    [latestRef, commitFilters, setSelectedChampion, fetchChampionBuild]
  );

  const handlePatchProtectionChange = useCallback(() => {
    triggerPatchProtectionChange({ ...latestRef.current.filters, patch: null });
  }, [triggerPatchProtectionChange, latestRef]);

  const orderedSpells = useMemo(
    () =>
      computeOrderedSpells(
        championBuild?.spells,
        selectedSpellPairIndex,
        championBuild?.spell_options,
        flashKey,
        false
      ),
    [championBuild?.spells, selectedSpellPairIndex, championBuild?.spell_options, flashKey]
  );

  return {
    filters,
    tierData,
    tierLoading,
    tierError,
    selectedChampion,
    championBuild,
    buildLoading,
    buildError,
    selectedRunePageIndex,
    selectedSpellPairIndex,
    selectedBuildIndex,
    orderedSpells,
    setSelectedRunePageIndex,
    setSelectedSpellPairIndex,
    setSelectedBuildIndex,
    handleTierListFilterChange,
    handleDetailFilterChange,
    selectChampion,
    openChampionShortcut,
    selectChampionById,
    clearSelectedChampion,
    retryTierList,
    retryChampionBuild,
    handlePatchProtectionChange,
    invalidateCache,
  };
}
