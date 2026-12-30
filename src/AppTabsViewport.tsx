import { Suspense, useCallback, useLayoutEffect, useMemo, useRef } from "react";
import type { ActiveTab } from "./types";
import type { useAppUpdater } from "./hooks/useAppUpdater";
import { useTabTransition } from "./hooks/useTabTransition";
import { TabErrorBoundary } from "./components/ui/ErrorBoundary";
import { FrozenTab } from "./components/ui/FrozenTab";
import type { usePreferences } from "./features/settings/usePreferences";
import { ProfileTab } from "./features/profile/ProfileTab";
import { useProfileMetaSummary } from "./features/profile/useProfileMetaSummary";
import type { ProfileChampionTarget } from "./features/profile/profileHelpers";
import type { ProfileSubTab } from "./features/profile/ProfileHeroCard";
import type { usePlayerProfile } from "./features/profile/usePlayerProfile";
import type { useLcuEvents } from "./features/champ-select/useLcuEvents";
import type { useAram } from "./features/aram/useAram";
import type { useArena } from "./features/arena/useArena";
import type { useRanked } from "./features/ranked/useRanked";
import { AramTab, ArenaTab, ChampSelectTab, RankedTab, SettingsTab } from "./lazyTabs";
import { resolveChampionShortcutDestination } from "./utils/championRouting";
import { useActiveChampMetaModel, useAramTabModels, useFavoritesModel, useSettingsTabModels } from "./appTabsModels";

export interface AppTabsViewportProps {
  activeTab: ActiveTab;
  profileSubTab: ProfileSubTab;
  onSelectProfileSubTab: (tab: ProfileSubTab) => void;
  isBooting: boolean;
  isBlockedByOverlay?: boolean;
  disableTabTransitions?: boolean;
  prefs: ReturnType<typeof usePreferences>;
  lcu: ReturnType<typeof useLcuEvents>;
  playerProfile: ReturnType<typeof usePlayerProfile>;
  ranked: ReturnType<typeof useRanked>;
  arena: ReturnType<typeof useArena>;
  aram: ReturnType<typeof useAram>;
  updater: ReturnType<typeof useAppUpdater>;
  onInvertSpells: () => void;
  onSelectTab: (tab: ActiveTab) => void;
}

export function AppTabsViewport({
  activeTab, profileSubTab, onSelectProfileSubTab, isBooting, isBlockedByOverlay = false,
  disableTabTransitions = false, prefs, lcu, playerProfile, ranked, arena, aram, updater,
  onInvertSpells, onSelectTab,
}: AppTabsViewportProps) {
  const { locale, committedLocale, preferences, navigationState, updateNavigationState } = prefs;
  const tabTransition = useTabTransition(activeTab, disableTabTransitions);
  const isEnteringProfile = tabTransition.enteringTab === "profile";
  const hasActiveTransition = !isEnteringProfile && (tabTransition.enteringTab !== null || tabTransition.exitingTab !== null);
  const visitedTabsRef = useRef<Set<ActiveTab> | null>(null);
  if (visitedTabsRef.current === null) visitedTabsRef.current = new Set([activeTab]);
  useLayoutEffect(() => { visitedTabsRef.current?.add(activeTab); }, [activeTab]);
  const isTabVisited = (tab: ActiveTab): boolean =>
    tab === activeTab || (!isEnteringProfile && tab === tabTransition.exitingTab) || Boolean(visitedTabsRef.current?.has(tab));

  const openRankedShortcut = ranked.openChampionShortcut;
  const openArenaShortcut = arena.openChampionShortcut;
  const openAramShortcut = aram.openChampionShortcut;
  const aramModels = useAramTabModels(aram);
  const favoritesModel = useFavoritesModel(prefs);
  const settingsModels = useSettingsTabModels(prefs, updater);
  const profileMetaMap = useProfileMetaSummary(
    activeTab === "profile", committedLocale, ranked.tierData, arena.tierData, aram.tierLists
  );

  const handleOpenChampionBuild = useCallback(
    (target: ProfileChampionTarget) => {
      const dest = resolveChampionShortcutDestination(target.gameModeKey);
      if (dest.tab === "arena") openArenaShortcut(target);
      else if (dest.tab === "aram") openAramShortcut(target, dest.aramMode);
      else openRankedShortcut(target);
      onSelectTab(dest.tab);
    },
    [openRankedShortcut, openArenaShortcut, openAramShortcut, onSelectTab]
  );

  const handleProfileModeFilterChange = useCallback((mode: string) => updateNavigationState({ profileMatchModeFilter: mode }), [updateNavigationState]);
  const handleRankedTierFilterChange = useCallback((tier: string) => updateNavigationState({ rankedChampionTierFilter: tier }), [updateNavigationState]);
  const handleArenaTierFilterChange = useCallback((tier: string) => updateNavigationState({ arenaChampionTierFilter: tier }), [updateNavigationState]);

  const profileResetKeys = useMemo(() => [playerProfile.profile, lcu.summoner], [playerProfile.profile, lcu.summoner]);
  const runesResetKeys = useMemo(() => [lcu.build, lcu.champSelect], [lcu.build, lcu.champSelect]);
  const activeChampMeta = useActiveChampMetaModel(lcu.build?.champion_id ?? 0, playerProfile.profile, favoritesModel);
  const rankedResetKeys = useMemo(() => [ranked.tierData, ranked.championBuild, ranked.selectedChampion], [ranked.tierData, ranked.championBuild, ranked.selectedChampion]);
  const arenaResetKeys = useMemo(() => [arena.tierData, arena.championBuild, arena.selectedChampion], [arena.tierData, arena.championBuild, arena.selectedChampion]);
  const aramResetKeys = useMemo(() => [aram.tierLists, aram.selectedChampionKey, aram.selectedClassicChampion, aram.classicBuild, aram.mayhemBuildsByChampion, aram.augmentsByChampion], [aram.tierLists, aram.selectedChampionKey, aram.selectedClassicChampion, aram.classicBuild, aram.mayhemBuildsByChampion, aram.augmentsByChampion]);
  const settingsResetKeys = useMemo(() => [locale, preferences], [locale, preferences]);

  return (
    <div
      className="tabs-viewport"
      data-entering-tab={hasActiveTransition ? (tabTransition.enteringTab ?? undefined) : undefined}
      data-exiting-tab={hasActiveTransition ? (tabTransition.exitingTab ?? undefined) : undefined}
      data-transition-dir={hasActiveTransition ? tabTransition.direction : undefined}
      aria-hidden={isBooting || isBlockedByOverlay || undefined}
    >
      {isTabVisited("profile") && (
        <FrozenTab isActive={activeTab === "profile"}><TabErrorBoundary tabId="profile" isActive={activeTab === "profile"} resetKeys={profileResetKeys}>
          <ProfileTab
            summoner={lcu.summoner}
            profile={playerProfile.profile}
            loading={playerProfile.profileLoading}
            errorMsg={playerProfile.profileError}
            onRefresh={playerProfile.refreshProfile}
            refreshCooldownUntilMs={playerProfile.refreshCooldownUntilMs}
            isActive={activeTab === "profile"}
            activeSubTab={profileSubTab}
            onSelectSubTab={onSelectProfileSubTab}
            savedModeFilter={navigationState?.profileMatchModeFilter}
            onModeFilterChange={handleProfileModeFilterChange}
            onOpenChampionBuild={handleOpenChampionBuild}
            favoriteChampionIds={favoritesModel.favoriteChampionIds}
            onToggleFavoriteChampion={favoritesModel.onToggleFavoriteChampion}
            championMetaMap={profileMetaMap}
          />
        </TabErrorBoundary></FrozenTab>
      )}

      {isTabVisited("runes") && (
        <FrozenTab isActive={activeTab === "runes"}><TabErrorBoundary tabId="runes" isActive={activeTab === "runes"} resetKeys={runesResetKeys}>
          <Suspense fallback={null}><ChampSelectTab
            isActive={activeTab === "runes"}
            build={lcu.build}
            champSelect={lcu.champSelect}
            summoner={lcu.summoner}
            gameflowPhase={lcu.gameflowPhase}
            loading={lcu.loading}
            errorMsg={lcu.errorMsg}
            orderedSpells={lcu.orderedSpells}
            flashKey={preferences.flashKey}
            selectedSpellPairIndex={lcu.selectedSpellPairIndex}
            selectedRunePageIndex={lcu.selectedRunePageIndex}
            selectedBuildIndex={lcu.selectedBuildIndex}
            injectionReport={lcu.injectionReport}
            autoInjectRunes={preferences.autoInjectRunes}
            autoInjectSpells={preferences.autoInjectSpells}
            autoInjectItems={preferences.autoInjectItems}
            onFilterChange={lcu.handleFilterChange}
            onSelectRunePage={lcu.handleSelectRunePage}
            onInvertSpells={onInvertSpells}
            onSelectSpellPair={lcu.handleSelectSpellPair}
            onSelectBuild={lcu.handleSelectBuild}
            onSelectLobbySlot={lcu.handleSelectLobbySlot}
            championMastery={activeChampMeta.mastery}
            isFavorite={activeChampMeta.isFavorite}
            onToggleFavorite={activeChampMeta.onToggleFavorite}
          /></Suspense>
        </TabErrorBoundary></FrozenTab>
      )}
      {isTabVisited("ranked") && (
        <FrozenTab isActive={activeTab === "ranked"}><TabErrorBoundary tabId="ranked" isActive={activeTab === "ranked"} resetKeys={rankedResetKeys}>
          <Suspense fallback={null}><RankedTab
            isActive={activeTab === "ranked"}
            filters={ranked.filters}
            tierData={ranked.tierData}
            tierLoading={ranked.tierLoading}
            tierError={ranked.tierError}
            selectedChampion={ranked.selectedChampion}
            championBuild={ranked.championBuild}
            buildLoading={ranked.buildLoading}
            buildError={ranked.buildError}
            orderedSpells={ranked.orderedSpells}
            flashKey={preferences.flashKey}
            selectedSpellPairIndex={ranked.selectedSpellPairIndex}
            selectedRunePageIndex={ranked.selectedRunePageIndex}
            selectedBuildIndex={ranked.selectedBuildIndex}
            onTierListFilterChange={ranked.handleTierListFilterChange}
            onDetailFilterChange={ranked.handleDetailFilterChange}
            onSelectChampion={ranked.selectChampion}
            onBackToTierList={ranked.clearSelectedChampion}
            onRetryTierList={ranked.retryTierList}
            onRetryBuild={ranked.retryChampionBuild}
            onSelectSpellPair={ranked.setSelectedSpellPairIndex}
            onSelectRunePage={ranked.setSelectedRunePageIndex}
            onSelectBuild={ranked.setSelectedBuildIndex}
            onSelectMatchupChampion={ranked.selectChampionById}
            savedChampionTierFilter={navigationState?.rankedChampionTierFilter}
            onChampionTierFilterChange={handleRankedTierFilterChange}
            favoriteChampionIds={favoritesModel.favoriteChampionIds}
            onToggleFavoriteChampion={favoritesModel.onToggleFavoriteChampion}
          /></Suspense>
        </TabErrorBoundary></FrozenTab>
      )}
      {isTabVisited("arena") && (
        <FrozenTab isActive={activeTab === "arena"}><TabErrorBoundary tabId="arena" isActive={activeTab === "arena"} resetKeys={arenaResetKeys}>
          <Suspense fallback={null}><ArenaTab
            isActive={activeTab === "arena"}
            filters={arena.filters}
            tierData={arena.tierData}
            tierLoading={arena.tierLoading}
            tierError={arena.tierError}
            selectedChampion={arena.selectedChampion}
            championBuild={arena.championBuild}
            buildLoading={arena.buildLoading}
            buildError={arena.buildError}
            selectedBuildIndex={arena.selectedBuildIndex}
            onPatchChange={arena.handlePatchChange}
            onDetailFilterChange={arena.handleDetailFilterChange}
            onSelectChampion={arena.selectChampion}
            onSelectSynergyChampion={arena.selectChampionById}
            onBackToTierList={arena.clearSelectedChampion}
            onRetryTierList={arena.retryTierList}
            onRetryBuild={arena.retryChampionBuild}
            onSelectBuild={arena.setSelectedBuildIndex}
            savedChampionTierFilter={navigationState?.arenaChampionTierFilter}
            onChampionTierFilterChange={handleArenaTierFilterChange}
            favoriteChampionIds={favoritesModel.favoriteChampionIds}
            onToggleFavoriteChampion={favoritesModel.onToggleFavoriteChampion}
          /></Suspense>
        </TabErrorBoundary></FrozenTab>
      )}
      {isTabVisited("aram") && (
        <FrozenTab isActive={activeTab === "aram"}><TabErrorBoundary tabId="aram" isActive={activeTab === "aram"} resetKeys={aramResetKeys}>
          <Suspense fallback={null}><AramTab
            isActive={activeTab === "aram"}
            flashKey={preferences.flashKey}
            mode={aramModels.mode}
            tierList={aramModels.tierList}
            classic={aramModels.classic}
            mayhem={aramModels.mayhem}
            favoriteChampionIds={favoritesModel.favoriteChampionIds}
            onToggleFavoriteChampion={favoritesModel.onToggleFavoriteChampion}
          /></Suspense>
        </TabErrorBoundary></FrozenTab>
      )}
      {isTabVisited("settings") && (
        <FrozenTab isActive={activeTab === "settings"}><TabErrorBoundary tabId="settings" isActive={activeTab === "settings"} resetKeys={settingsResetKeys}>
          <Suspense fallback={null}><SettingsTab
            isActive={activeTab === "settings"}
            preferences={preferences}
            onUpdatePreference={prefs.updatePreference}
            general={settingsModels.general}
            appearance={settingsModels.appearance}
            updates={settingsModels.updates}
            favorites={settingsModels.favorites}
          /></Suspense>
        </TabErrorBoundary></FrozenTab>
      )}
    </div>
  );
}
