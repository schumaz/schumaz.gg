import { CSSProperties, useCallback, useEffect, useMemo, useRef, useState } from "react";
import "./App.css";
import appIconUrl from "./assets/app-icon.png";
import { ActiveTab, FlashKeyPreference } from "./types";
import { injectorIpc } from "./services/ipc";
import { I18nProvider } from "./i18n";
import { useAppBootstrap } from "./hooks/useAppBootstrap";
import { useAppUpdater } from "./hooks/useAppUpdater";
import { useCacheClearInvalidation } from "./hooks/useCacheClearInvalidation";
import { useWindowGraphicsMode } from "./hooks/useWindowMinimized";
import { resolveCachedAssetUrl } from "./utils/assets";
import { computeOrderedSpells } from "./utils/spells";
import { ARAM_DOCK_ICON_URL, ErrorBoundary, NavigationDock, ShellErrorBoundary, StartupLoadingScreen, StatusDock } from "./components/ui";
import { FlashOnboardingModal, LanguageOnboardingModal, profileBlurPercentToPx, usePreferences } from "./features/settings";
import { ProfileWallpaperBackdrop, usePlayerProfile } from "./features/profile";
import { isSpellsLockedPhase, useLcuEvents } from "./features/champ-select";
import { useAram } from "./features/aram";
import { useArena } from "./features/arena";
import { useRanked } from "./features/ranked";
import { AppTabsViewport } from "./AppTabsViewport";

export * from "./types";
export * from "./utils/spells";

export interface AppProps { forceStartupLoading?: boolean; }

function App({ forceStartupLoading }: AppProps = {}) {
  const [activeTab, setActiveTab] = useState<ActiveTab>("profile");
  const patchChangeHandlersRef = useRef<Array<() => void>>([]);

  const handleFlashKeyChange = (newFlashKey: FlashKeyPreference) => {
    if (
      isSpellsLockedPhase(lcu.gameflowPhase, lcu.champSelect?.is_lobby_preselect) ||
      lcu.build?.supports_spells === false ||
      lcu.champSelect?.queue_mode === "Arena"
    ) {
      return;
    }
    const reordered = computeOrderedSpells(
      lcu.build?.spells,
      lcu.selectedSpellPairIndex,
      lcu.build?.spell_options,
      newFlashKey,
      lcu.spellsInverted
    );
    if (reordered.length >= 2) {
      injectorIpc.injectSummonerSpells(reordered[0].id, reordered[1].id, null).catch(() => {});
    }
  };

  const handlePatchProtectionChange = () => {
    if (lcu.build) lcu.handleFilterChange("patch", "");
    for (const handler of patchChangeHandlersRef.current) handler();
  };

  const prefs = usePreferences(handleFlashKeyChange, handlePatchProtectionChange);
  const { locale, preferences, navigationState, updateNavigationState } = prefs;

  const lcu = useLcuEvents(preferences.flashKey, {
    onChampionPulled: () => setActiveTab("runes"),
    onMatchEnded: () => setActiveTab("profile"),
    locale,
    localeReady: prefs.preferencesReady,
  });

  const graphics = useWindowGraphicsMode(lcu.gameflowPhase);

  const updater = useAppUpdater({
    enabled: import.meta.env.MODE !== "test",
    lcuInitialChecked: lcu.lcuInitialChecked,
    gameflowPhase: lcu.gameflowPhase,
    isInChampSelect: lcu.champSelect !== null,
  });

  const currentChampionId = lcu.champSelect?.champion_id ?? lcu.build?.champion_id ?? null;

  const aramPersistence = useMemo(
    () => ({ savedAramMode: navigationState?.savedAramMode ?? null, savedLastChampion: navigationState?.aramMayhemLastChampion ?? null, onNavigationPatch: updateNavigationState }),
    [navigationState?.savedAramMode, navigationState?.aramMayhemLastChampion, updateNavigationState]
  );

  const rankedPersistence = useMemo(
    () => ({ savedFilters: navigationState ? { region: navigationState.rankedFilterRegion, tier: navigationState.rankedFilterTier, lane: navigationState.rankedFilterLane, patch: navigationState.rankedFilterPatch ?? null } : undefined, onNavigationPatch: updateNavigationState }),
    [navigationState, updateNavigationState]
  );

  const arenaPersistence = useMemo(
    () => ({ savedFilters: navigationState ? { patch: navigationState.arenaFilterPatch ?? null } : undefined, onNavigationPatch: updateNavigationState }),
    [navigationState?.arenaFilterPatch, updateNavigationState]
  );

  const patch48hProtection = preferences.patch48hProtection ?? true;
  const aram = useAram(activeTab === "aram", currentChampionId, locale, aramPersistence, preferences.flashKey);
  const ranked = useRanked(activeTab === "ranked", preferences.flashKey, patch48hProtection, locale, rankedPersistence);
  const arena = useArena(activeTab === "arena", patch48hProtection, locale, arenaPersistence);

  useEffect(() => {
    patchChangeHandlersRef.current = [ranked.handlePatchProtectionChange, arena.handlePatchProtectionChange, aram.handlePatchProtectionChange];
  }, [ranked.handlePatchProtectionChange, arena.handlePatchProtectionChange, aram.handlePatchProtectionChange]);

  const handleInvalidateBuildsCache = useCallback(() => {
    ranked.invalidateCache();
    arena.invalidateCache();
    aram.invalidateCache();
  }, [ranked.invalidateCache, arena.invalidateCache, aram.invalidateCache]);

  useCacheClearInvalidation({ onInvalidateBuilds: handleInvalidateBuildsCache });

  const playerProfile = usePlayerProfile(lcu.summoner, locale);

  const startupEnabled = forceStartupLoading ?? import.meta.env.MODE !== "test";
  const prefersReducedMotion =
    typeof window !== "undefined" &&
    (window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false);

  const criticalImageUrls = useMemo(() => {
    const urls = [appIconUrl, resolveCachedAssetUrl(ARAM_DOCK_ICON_URL)];
    if (prefs.wallpaperVisible && playerProfile.profile?.background_splash_url) {
      urls.push(resolveCachedAssetUrl(playerProfile.profile.background_splash_url));
    }
    return urls;
  }, [prefs.wallpaperVisible, playerProfile.profile?.background_splash_url]);

  const boot = useAppBootstrap({
    enabled: startupEnabled,
    preferencesReady: prefs.preferencesReady,
    lcuInitialChecked: lcu.lcuInitialChecked,
    profileInitialReady: playerProfile.profileInitialReady,
    criticalImageUrls,
    reducedMotion: prefersReducedMotion || !prefs.hardwareAcceleration,
  });

  const effectiveProfileUiBlurPx = prefs.wallpaperVisible ? profileBlurPercentToPx(prefs.profileBlur) : 0;
  const profileBlurOff = activeTab === "profile" && effectiveProfileUiBlurPx <= 0;
  const hasProfileWallpaper = activeTab === "profile" && prefs.wallpaperVisible;

  const handleInvertSpells = useCallback(() => {
    prefs.updatePreference("flashKey", preferences.flashKey === "D" ? "F" : "D");
  }, [prefs.updatePreference, preferences.flashKey]);

  const handleAramDockClick = useCallback(() => {
    const wasAlreadyOnAram = activeTab === "aram";
    setActiveTab("aram");
    aram.handleAramDockClick(wasAlreadyOnAram);
  }, [activeTab, aram.handleAramDockClick]);

  const handleRankedDockClick = useCallback(() => {
    const wasAlreadyOnRanked = activeTab === "ranked";
    setActiveTab("ranked");
    if (wasAlreadyOnRanked && ranked.selectedChampion) ranked.clearSelectedChampion();
  }, [activeTab, ranked.selectedChampion, ranked.clearSelectedChampion]);

  const handleArenaDockClick = useCallback(() => {
    const wasAlreadyOnArena = activeTab === "arena";
    setActiveTab("arena");
    if (wasAlreadyOnArena && arena.selectedChampion) arena.clearSelectedChampion();
  }, [activeTab, arena.selectedChampion, arena.clearSelectedChampion]);

  const hasOnboardingOverlay = !boot.isBooting && prefs.preferencesReady && (prefs.needsLanguageOnboarding || prefs.needsFlashOnboarding);

  return (
    <I18nProvider locale={locale} onLocaleChange={prefs.changeLanguage}>
      <main
        className={`container ${activeTab === "profile" ? "profile-active" : ""} ${
          profileBlurOff ? "profile-blur-off" : ""
        } ${hasProfileWallpaper ? "has-profile-wallpaper" : ""} ${graphics.shellClassName} ${
          !prefs.hardwareAcceleration ? "gpu-effects-disabled" : ""
        }`}
        style={activeTab === "profile" ? ({ "--profile-ui-blur": `${effectiveProfileUiBlurPx}px` } as CSSProperties) : undefined}
      >
        <ErrorBoundary fallback={null}>
          <ProfileWallpaperBackdrop
            activeTab={activeTab}
            summoner={lcu.summoner}
            profile={playerProfile.profile}
            wallpaperVisible={prefs.wallpaperVisible}
          />
        </ErrorBoundary>

        <StatusDock
          summoner={lcu.summoner}
          updateState={updater.updateState}
          onRestartUpdate={updater.installAndRestart}
          onOpenPortableRelease={updater.openPortableRelease}
          onDismissUpdate={updater.dismissUpdate}
        />

        <ShellErrorBoundary>
          <AppTabsViewport
            activeTab={activeTab}
            isBooting={boot.isBooting}
            isBlockedByOverlay={hasOnboardingOverlay}
            disableTabTransitions={boot.isBooting || graphics.isZeroGpu || prefersReducedMotion}
            prefs={prefs}
            lcu={lcu}
            playerProfile={playerProfile}
            ranked={ranked}
            arena={arena}
            aram={aram}
            updater={updater}
            onInvertSpells={handleInvertSpells}
            onSelectTab={setActiveTab}
          />

          <NavigationDock
            activeTab={activeTab}
            onTabChange={setActiveTab}
            onRankedClick={handleRankedDockClick}
            onArenaClick={handleArenaDockClick}
            onAramClick={handleAramDockClick}
            aramIconSrc={resolveCachedAssetUrl(ARAM_DOCK_ICON_URL)}
          />

          {boot.isBooting ? (
            <StartupLoadingScreen
              progress={boot.progress}
              stageKey={boot.stageKey}
              isExiting={boot.isExiting}
            />
          ) : !prefs.preferencesReady ? null : prefs.needsLanguageOnboarding ? (
            <LanguageOnboardingModal
              selectedLocale={locale}
              onSelectLocale={prefs.previewOnboardingLocale}
              onConfirm={prefs.confirmLanguageOnboarding}
            />
          ) : prefs.needsFlashOnboarding ? (
            <FlashOnboardingModal
              selectedFlashKey={preferences.flashKey}
              onSelectFlashKey={prefs.previewOnboardingFlashKey}
              onConfirm={prefs.confirmFlashOnboarding}
            />
          ) : null}
        </ShellErrorBoundary>
      </main>
    </I18nProvider>
  );
}

export default App;
