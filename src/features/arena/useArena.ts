import { useCallback } from "react";
import type { AppLocale, ArenaChampionEntry, ArenaTierListResponse } from "../../types";
import type { ChampionShortcutTarget } from "../../utils/championRouting";
import { arenaIpc } from "../../services/ipc";
import { useTierBuildController } from "../../hooks/useTierBuildController";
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
    ArenaFilters,
    ArenaTierListResponse,
    ArenaChampionEntry,
    NonNullable<UseArenaPersistenceOptions["savedFilters"]>
  >({
    isActive,
    patch48hProtection,
    locale,
    savedFilters: persistence?.savedFilters,
    defaultFilters: DEFAULT_ARENA_FILTERS,
    extractIniFilters: extractIniArenaFilters,
    buildCacheKey: buildArenaCacheKey,
    fetchTierList: (targetFilters) => arenaIpc.getArenaTierList(targetFilters.patch),
    fetchChampionBuild: (champion, targetFilters) =>
      arenaIpc.getArenaChampionBuild(champion.id, targetFilters.patch),
    tierErrorKey: "arenaTab.fetchTierListError",
    buildErrorKey: "arenaTab.fetchBuildError",
    onPersistFilters: (next) => onNavigationPatch?.({ arenaFilterPatch: next.patch ?? "" }),
  });

  const handlePatchChange = useCallback(
    (value: string) => {
      commitFilters({ patch: value.trim() || null }, { persist: true, clearTierError: true });
    },
    [commitFilters]
  );

  const selectChampion = useCallback(
    (entry: ArenaChampionEntry) => selectChampionRaw(entry),
    [selectChampionRaw]
  );

  const openChampionShortcut = useCallback(
    (shortcut: ChampionShortcutTarget) => {
      selectChampionRaw(resolveArenaShortcutEntry(shortcut, latestRef.current.tierData));
    },
    [selectChampionRaw, latestRef]
  );

  const selectChampionById = useCallback(
    (championId: number) => {
      const { tierData: td, championBuild: cb } = latestRef.current;
      const fromTierList = td?.champions.find((c) => c.id === championId);
      if (fromTierList) {
        selectChampionRaw(fromTierList);
        return;
      }

      const fromSynergy = cb?.arena_synergies?.find((syn) => syn.champion_id === championId);
      if (fromSynergy) {
        selectChampionRaw(synergyToArenaChampionEntry(fromSynergy));
      }
    },
    [selectChampionRaw, latestRef]
  );

  const handleDetailFilterChange = useCallback(
    (filterType: "position" | "tier" | "region" | "patch", value: string) => {
      if (filterType !== "patch") return;
      const nextFilters = commitFilters(
        { patch: value.trim() || null },
        { persist: true, clearTierError: true }
      );
      if (latestRef.current.selectedChampion) {
        void fetchChampionBuild(latestRef.current.selectedChampion, nextFilters);
      }
    },
    [commitFilters, latestRef, fetchChampionBuild]
  );

  const handlePatchProtectionChange = useCallback(() => {
    triggerPatchProtectionChange({ patch: null });
  }, [triggerPatchProtectionChange]);

  return {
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
    handlePatchChange,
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
