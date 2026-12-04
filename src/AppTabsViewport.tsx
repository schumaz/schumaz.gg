import { useCallback } from "react";
import type { ActiveTab } from "./types";
import type { useAppUpdater } from "./hooks/useAppUpdater";
import { useTabTransition } from "./hooks/useTabTransition";
import { TabErrorBoundary } from "./components/ui";
import { SettingsTab, type usePreferences } from "./features/settings";
import { ProfileTab, type ProfileChampionTarget, type usePlayerProfile } from "./features/profile";
import { ChampSelectTab, type useLcuEvents } from "./features/champ-select";
import { AramTab, type useAram } from "./features/aram";
import { ArenaTab, type useArena } from "./features/arena";
import { RankedTab, type useRanked } from "./features/ranked";
import { resolveChampionShortcutDestination } from "./utils/championRouting";

export interface AppTabsViewportProps {
  activeTab: ActiveTab;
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
  activeTab,
  isBooting,
  isBlockedByOverlay = false,
  disableTabTransitions = false,
  prefs,
  lcu,
  playerProfile,
  ranked,
  arena,
  aram,
  updater,
  onInvertSpells,
  onSelectTab,
}: AppTabsViewportProps) {
  const { locale, preferences, navigationState, updateNavigationState } = prefs;
  const tabTransition = useTabTransition(activeTab, disableTabTransitions);
  const hasActiveTransition = tabTransition.enteringTab !== null || tabTransition.exitingTab !== null;

  const openRankedShortcut = ranked.openChampionShortcut;
  const openArenaShortcut = arena.openChampionShortcut;
  const openAramShortcut = aram.openChampionShortcut;
  const { checkForUpdates, installAndRestart, openPortableRelease } = updater;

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

  const handleCheckForUpdates = useCallback(() => { void checkForUpdates({ manual: true }); }, [checkForUpdates]);
  const handleRestartToUpdate = useCallback(() => { void installAndRestart(); }, [installAndRestart]);
  const handleOpenPortableRelease = useCallback(() => { void openPortableRelease(); }, [openPortableRelease]);

  return (
    <div
      className="tabs-viewport"
      data-entering-tab={tabTransition.enteringTab ?? undefined}
      data-exiting-tab={tabTransition.exitingTab ?? undefined}
      data-transition-dir={hasActiveTransition ? tabTransition.direction : undefined}
      aria-hidden={isBooting || isBlockedByOverlay || undefined}
    >
      <TabErrorBoundary tabId="profile" isActive={activeTab === "profile"} resetKeys={[playerProfile.profile, lcu.summoner]}>
        <ProfileTab
          summoner={lcu.summoner}
          profile={playerProfile.profile}
          loading={playerProfile.profileLoading}
          errorMsg={playerProfile.profileError}
          onRefresh={playerProfile.refreshProfile}
          refreshCooldownUntilMs={playerProfile.refreshCooldownUntilMs}
          profileBlur={prefs.profileBlur}
          wallpaperVisible={prefs.wallpaperVisible}
          isActive={activeTab === "profile"}
          savedModeFilter={navigationState?.profileMatchModeFilter}
          onModeFilterChange={handleProfileModeFilterChange}
          onOpenChampionBuild={handleOpenChampionBuild}
        />
      </TabErrorBoundary>

      <TabErrorBoundary tabId="runes" isActive={activeTab === "runes"} resetKeys={[lcu.build, lcu.champSelect]}>
        <ChampSelectTab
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
          onFilterChange={lcu.handleFilterChange}
          onSelectRunePage={lcu.handleSelectRunePage}
          onInvertSpells={onInvertSpells}
          onSelectSpellPair={lcu.handleSelectSpellPair}
          onSelectBuild={lcu.handleSelectBuild}
          onSelectLobbySlot={lcu.handleSelectLobbySlot}
        />
      </TabErrorBoundary>

      <TabErrorBoundary tabId="ranked" isActive={activeTab === "ranked"} resetKeys={[ranked.tierData, ranked.championBuild, ranked.selectedChampion]}>
        <RankedTab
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
          selectedRunePageIndex={ranked.selectedRunePageIndex}
          selectedBuildIndex={ranked.selectedBuildIndex}
          onTierListFilterChange={ranked.handleTierListFilterChange}
          onDetailFilterChange={ranked.handleDetailFilterChange}
          onSelectChampion={ranked.selectChampion}
          onBackToTierList={ranked.clearSelectedChampion}
          onRetryTierList={ranked.retryTierList}
          onRetryBuild={ranked.retryChampionBuild}
          onSelectRunePage={ranked.setSelectedRunePageIndex}
          onSelectBuild={ranked.setSelectedBuildIndex}
          onSelectMatchupChampion={ranked.selectChampionById}
          savedChampionTierFilter={navigationState?.rankedChampionTierFilter}
          onChampionTierFilterChange={handleRankedTierFilterChange}
        />
      </TabErrorBoundary>

      <TabErrorBoundary tabId="arena" isActive={activeTab === "arena"} resetKeys={[arena.tierData, arena.championBuild, arena.selectedChampion]}>
        <ArenaTab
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
        />
      </TabErrorBoundary>

      <TabErrorBoundary tabId="aram" isActive={activeTab === "aram"} resetKeys={[aram.tierLists, aram.selectedChampionKey, aram.selectedClassicChampion, aram.classicBuild, aram.mayhemBuildsByChampion, aram.augmentsByChampion]}>
        <AramTab
          isActive={activeTab === "aram"}
          savedMode={aram.savedMode}
          showChooser={aram.showChooser}
          tierLists={aram.tierLists}
          tierLoading={aram.tierLoading}
          tierErrors={aram.tierErrors}
          selectedChampionKey={aram.selectedChampionKey}
          augmentsByChampion={aram.augmentsByChampion}
          augmentsLoading={aram.augmentsLoading}
          augmentsError={aram.augmentsError}
          onSelectMode={aram.selectMode}
          onSelectChampion={aram.selectChampion}
          onRetryTierList={aram.retryTierList}
          onRetryAugments={aram.retryAugments}
          selectedClassicChampion={aram.selectedClassicChampion}
          classicBuild={aram.classicBuild}
          classicBuildLoading={aram.classicBuildLoading}
          classicBuildError={aram.classicBuildError}
          classicOrderedSpells={aram.classicOrderedSpells}
          classicRunePageIndex={aram.classicRunePageIndex}
          classicBuildIndex={aram.classicBuildIndex}
          onSelectClassicChampion={aram.selectClassicChampion}
          onBackToClassicList={aram.clearSelectedClassicChampion}
          onClassicDetailFilterChange={aram.handleClassicDetailFilterChange}
          onRetryClassicBuild={aram.retryClassicBuild}
          onSelectClassicRunePage={aram.setClassicRunePageIndex}
          onSelectClassicBuild={aram.setClassicBuildIndex}
          mayhemPanel={aram.mayhemPanel}
          onSelectMayhemPanel={aram.setMayhemPanel}
          mayhemBuildsByChampion={aram.mayhemBuildsByChampion}
          mayhemBuildLoading={aram.mayhemBuildLoading}
          mayhemBuildError={aram.mayhemBuildError}
          mayhemOrderedSpells={aram.mayhemOrderedSpells}
          mayhemBuildIndex={aram.mayhemBuildIndex}
          onSelectMayhemBuild={aram.setMayhemBuildIndex}
          onRetryMayhemBuild={aram.retryMayhemBuild}
          flashKey={preferences.flashKey}
        />
      </TabErrorBoundary>

      <TabErrorBoundary tabId="settings" isActive={activeTab === "settings"} resetKeys={[locale, preferences]}>
        <SettingsTab
          preferences={preferences}
          onUpdatePreference={prefs.updatePreference}
          locale={locale}
          onChangeLanguage={prefs.changeLanguage}
          closeToTray={prefs.closeToTray}
          onCloseToTrayChange={prefs.updateCloseToTray}
          profileBlur={prefs.profileBlur}
          onProfileBlurChange={prefs.updateProfileBlur}
          wallpaperVisible={prefs.wallpaperVisible}
          onWallpaperVisibleChange={prefs.updateWallpaperVisible}
          hardwareAcceleration={prefs.hardwareAcceleration}
          onHardwareAccelerationChange={prefs.updateHardwareAcceleration}
          gpuRestartRequired={prefs.gpuRestartRequired}
          onRestartApp={prefs.restartApp}
          isActive={activeTab === "settings"}
          updateState={updater.updateState}
          distributionInfo={updater.distributionInfo}
          lastUpdateCheckResult={updater.lastCheckResult}
          lastUpdateCheckEpochSecs={updater.lastCheckEpochSecs}
          onCheckForUpdates={handleCheckForUpdates}
          onRestartToUpdate={handleRestartToUpdate}
          onOpenPortableRelease={handleOpenPortableRelease}
        />
      </TabErrorBoundary>
    </div>
  );
}
