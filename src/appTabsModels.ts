import { useCallback, useMemo } from "react";
import type { PlayerProfile } from "./types";
import type { useAppUpdater } from "./hooks/useAppUpdater";
import type {
  AramClassicModel,
  AramMayhemModel,
  AramModeModel,
  AramTierListModel,
  useAram,
} from "./features/aram";
import type {
  SettingsAppearanceModel,
  SettingsFavoritesModel,
  SettingsGeneralModel,
  SettingsUpdatesModel,
  usePreferences,
} from "./features/settings";

/**
 * Memoizes cohesive ARAM tab view models from `useAram` state to preserve `AramTab` memoization.
 */
export function useAramTabModels(aram: ReturnType<typeof useAram>) {
  const mode = useMemo<AramModeModel>(
    () => ({
      savedMode: aram.savedMode,
      showChooser: aram.showChooser,
      onSelectMode: aram.selectMode,
    }),
    [aram.savedMode, aram.showChooser, aram.selectMode]
  );

  const tierList = useMemo<AramTierListModel>(
    () => ({
      lists: aram.tierLists,
      loading: aram.tierLoading,
      errors: aram.tierErrors,
      onRetry: aram.retryTierList,
    }),
    [aram.tierLists, aram.tierLoading, aram.tierErrors, aram.retryTierList]
  );

  const classic = useMemo<AramClassicModel>(
    () => ({
      selectedChampion: aram.selectedClassicChampion,
      build: aram.classicBuild,
      buildLoading: aram.classicBuildLoading,
      buildError: aram.classicBuildError,
      orderedSpells: aram.classicOrderedSpells,
      spellPairIndex: aram.classicSpellPairIndex,
      runePageIndex: aram.classicRunePageIndex,
      buildIndex: aram.classicBuildIndex,
      onSelectChampion: aram.selectClassicChampion,
      onBackToList: aram.clearSelectedClassicChampion,
      onDetailFilterChange: aram.handleClassicDetailFilterChange,
      onRetryBuild: aram.retryClassicBuild,
      onSelectSpellPair: aram.setClassicSpellPairIndex,
      onSelectRunePage: aram.setClassicRunePageIndex,
      onSelectBuild: aram.setClassicBuildIndex,
    }),
    [
      aram.selectedClassicChampion,
      aram.classicBuild,
      aram.classicBuildLoading,
      aram.classicBuildError,
      aram.classicOrderedSpells,
      aram.classicSpellPairIndex,
      aram.classicRunePageIndex,
      aram.classicBuildIndex,
      aram.selectClassicChampion,
      aram.clearSelectedClassicChampion,
      aram.handleClassicDetailFilterChange,
      aram.retryClassicBuild,
      aram.setClassicSpellPairIndex,
      aram.setClassicRunePageIndex,
      aram.setClassicBuildIndex,
    ]
  );

  const mayhem = useMemo<AramMayhemModel>(
    () => ({
      selectedChampionKey: aram.selectedChampionKey,
      onSelectChampion: aram.selectChampion,
      augmentsByChampion: aram.augmentsByChampion,
      augmentsLoading: aram.augmentsLoading,
      augmentsError: aram.augmentsError,
      onRetryAugments: aram.retryAugments,
      panel: aram.mayhemPanel,
      onSelectPanel: aram.setMayhemPanel,
      buildsByChampion: aram.mayhemBuildsByChampion,
      buildLoading: aram.mayhemBuildLoading,
      buildError: aram.mayhemBuildError,
      orderedSpells: aram.mayhemOrderedSpells,
      spellPairIndex: aram.mayhemSpellPairIndex,
      buildIndex: aram.mayhemBuildIndex,
      onSelectSpellPair: aram.setMayhemSpellPairIndex,
      onSelectBuild: aram.setMayhemBuildIndex,
      onRetryBuild: aram.retryMayhemBuild,
    }),
    [
      aram.selectedChampionKey,
      aram.selectChampion,
      aram.augmentsByChampion,
      aram.augmentsLoading,
      aram.augmentsError,
      aram.retryAugments,
      aram.mayhemPanel,
      aram.setMayhemPanel,
      aram.mayhemBuildsByChampion,
      aram.mayhemBuildLoading,
      aram.mayhemBuildError,
      aram.mayhemOrderedSpells,
      aram.mayhemSpellPairIndex,
      aram.mayhemBuildIndex,
      aram.setMayhemSpellPairIndex,
      aram.setMayhemBuildIndex,
      aram.retryMayhemBuild,
    ]
  );

  return { mode, tierList, classic, mayhem };
}

/**
 * Memoizes cohesive Settings tab models from `usePreferences` and `useAppUpdater`.
 */
export function useSettingsTabModels(
  prefs: ReturnType<typeof usePreferences>,
  updater: ReturnType<typeof useAppUpdater>
) {
  const { checkForUpdates, installAndRestart, openPortableRelease } = updater;

  const handleCheckForUpdates = useCallback(() => {
    void checkForUpdates({ manual: true });
  }, [checkForUpdates]);
  const handleRestartToUpdate = useCallback(() => {
    void installAndRestart();
  }, [installAndRestart]);
  const handleOpenPortableRelease = useCallback(() => {
    void openPortableRelease();
  }, [openPortableRelease]);

  const general = useMemo<SettingsGeneralModel>(
    () => ({
      closeToTray: prefs.closeToTray,
      onCloseToTrayChange: prefs.updateCloseToTray,
    }),
    [prefs.closeToTray, prefs.updateCloseToTray]
  );

  const appearance = useMemo<SettingsAppearanceModel>(
    () => ({
      profileBlur: prefs.profileBlur,
      onProfileBlurChange: prefs.updateProfileBlur,
      wallpaperVisible: prefs.wallpaperVisible,
      onWallpaperVisibleChange: prefs.updateWallpaperVisible,
      hardwareAcceleration: prefs.hardwareAcceleration,
      onHardwareAccelerationChange: prefs.updateHardwareAcceleration,
      gpuRestartRequired: prefs.gpuRestartRequired,
      onRestartApp: prefs.restartApp,
    }),
    [
      prefs.profileBlur,
      prefs.updateProfileBlur,
      prefs.wallpaperVisible,
      prefs.updateWallpaperVisible,
      prefs.hardwareAcceleration,
      prefs.updateHardwareAcceleration,
      prefs.gpuRestartRequired,
      prefs.restartApp,
    ]
  );

  const updates = useMemo<SettingsUpdatesModel>(
    () => ({
      updateState: updater.updateState,
      distributionInfo: updater.distributionInfo,
      lastCheckResult: updater.lastCheckResult,
      lastCheckEpochSecs: updater.lastCheckEpochSecs,
      onCheckForUpdates: handleCheckForUpdates,
      onRestartToUpdate: handleRestartToUpdate,
      onOpenPortableRelease: handleOpenPortableRelease,
    }),
    [
      updater.updateState,
      updater.distributionInfo,
      updater.lastCheckResult,
      updater.lastCheckEpochSecs,
      handleCheckForUpdates,
      handleRestartToUpdate,
      handleOpenPortableRelease,
    ]
  );

  const favorites = useMemo<SettingsFavoritesModel>(
    () => ({
      count: prefs.favoriteChampions.length,
      onResetFavorites: prefs.resetFavoriteChampions,
    }),
    [prefs.favoriteChampions.length, prefs.resetFavoriteChampions]
  );

  return { general, appearance, updates, favorites };
}

/**
 * Memoizes a `ReadonlySet` of favorite champion IDs and toggle callback for Tier Lists.
 */
export function useFavoritesModel(prefs: ReturnType<typeof usePreferences>) {
  const favoriteChampionIds = useMemo<ReadonlySet<number>>(
    () => new Set(prefs.favoriteChampions),
    [prefs.favoriteChampions]
  );

  return {
    favoriteChampionIds,
    onToggleFavoriteChampion: prefs.toggleFavoriteChampion,
  };
}

/**
 * Derives active Champ Select favorite status and personal mastery entry from profile data.
 */
export function useActiveChampMetaModel(
  championId: number,
  profile: PlayerProfile | null,
  favoritesModel: ReturnType<typeof useFavoritesModel>
) {
  const isFavorite = championId > 0 && favoritesModel.favoriteChampionIds.has(championId);
  const onToggleFavorite = useCallback(() => {
    if (championId > 0) favoritesModel.onToggleFavoriteChampion(championId);
  }, [championId, favoritesModel.onToggleFavoriteChampion]);
  const mastery = useMemo(() => {
    const list = profile?.all_masteries?.length ? profile.all_masteries : profile?.top_masteries;
    return championId > 0 ? (list?.find((m) => m.champion_id === championId) ?? null) : null;
  }, [championId, profile]);

  return { isFavorite, onToggleFavorite, mastery };
}
