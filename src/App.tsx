import { CSSProperties, Suspense, startTransition, useCallback, useEffect, useMemo, useRef, useState } from "react";
import "./App.css";
import appIconUrl from "./assets/app-icon.png";
import { ActiveTab, FlashKeyPreference } from "./types";
import { injectorIpc } from "./services/ipc";
import { I18nProvider } from "./i18n";
import { useAppBootstrap } from "./hooks/useAppBootstrap";
import { useAppUpdater } from "./hooks/useAppUpdater";
import { useCacheClearInvalidation } from "./hooks/useCacheClearInvalidation";
import { useWindowControls } from "./hooks/useWindowControls";
import { useWindowGraphicsMode } from "./hooks/useWindowMinimized";
import { resolveCachedAssetUrl } from "./utils/assets";
import { computeOrderedSpells } from "./utils/spells";
import { ErrorBoundary, ShellErrorBoundary } from "./components/ui/ErrorBoundary";
import { ARAM_DOCK_ICON_URL, NavigationDock } from "./components/ui/NavigationDock";
import { isArenaBuildContext } from "./components/ui/queueContext";
import { StartupLoadingScreen } from "./components/ui/StartupLoadingScreen";
import { StatusDock } from "./components/ui/StatusDock";
import { TooltipProvider } from "./components/ui/Tooltip";
import { profileBlurPercentToPx } from "./features/settings/preferencesStorage";
import { usePreferences } from "./features/settings/usePreferences";
import { ProfileWallpaperBackdrop } from "./features/profile/ProfileWallpaperBackdrop";
import { usePlayerProfile } from "./features/profile/usePlayerProfile";
import { isInGamePhase, isSpellsLockedPhase, useLcuEvents } from "./features/champ-select/useLcuEvents";
import { useAram } from "./features/aram/useAram";
import { useArena } from "./features/arena/useArena";
import { useRanked } from "./features/ranked/useRanked";
import { AppTabsViewport } from "./AppTabsViewport";
import { useAppNavigation } from "./appNavigation";
import { FlashOnboardingModal, LanguageOnboardingModal, scheduleChampSelectTabPrefetch } from "./lazyTabs";

export * from "./types";
export * from "./utils/spells";

export interface AppProps { forceStartupLoading?: boolean; }

const isSpellsEditBlocked = (cur: ReturnType<typeof useLcuEvents>): boolean =>
  cur.build?.supports_spells === false || isSpellsLockedPhase(cur.gameflowPhase, cur.champSelect?.is_lobby_preselect) || isArenaBuildContext(cur.build, cur.champSelect);

function App({ forceStartupLoading }: AppProps = {}) {
  const [activeTab, setActiveTab] = useState<ActiveTab>("profile");
  const patchChangeHandlersRef = useRef<Array<() => void>>([]);
  const lcuRef = useRef<ReturnType<typeof useLcuEvents> | null>(null);

  const handleSelectTab = useCallback((tab: ActiveTab) => startTransition(() => setActiveTab(tab)), []);
  const handleChampionPulled = useCallback(() => handleSelectTab("runes"), [handleSelectTab]);
  const handleMatchEnded = useCallback(() => handleSelectTab("profile"), [handleSelectTab]);

  const handleFlashKeyChange = useCallback((newFlashKey: FlashKeyPreference) => {
    const cur = lcuRef.current;
    if (!cur || isSpellsEditBlocked(cur)) return;
    const reordered = computeOrderedSpells(cur.build?.spells, cur.selectedSpellPairIndex, cur.build?.spell_options, newFlashKey, cur.spellsInverted);
    if (reordered.length >= 2) injectorIpc.injectSummonerSpells(reordered[0].id, reordered[1].id, cur.build?.champion_id ?? null).catch(() => {});
  }, []);

  const handlePatchProtectionChange = useCallback(() => {
    if (lcuRef.current?.build) lcuRef.current.handleFilterChange("patch", "");
    for (const handler of patchChangeHandlersRef.current) handler();
  }, []);

  const prefs = usePreferences(handleFlashKeyChange, handlePatchProtectionChange);
  const { locale, committedLocale, preferences, navigationState, updateNavigationState } = prefs;

  const lcu = useLcuEvents(preferences.flashKey, {
    onChampionPulled: handleChampionPulled,
    onMatchEnded: handleMatchEnded,
    locale: committedLocale,
    localeReady: prefs.preferencesReady,
  });
  lcuRef.current = lcu;
  useEffect(() => (lcu.summoner ? scheduleChampSelectTabPrefetch() : undefined), [lcu.summoner]);

  const windowControls = useWindowControls();
  const graphics = useWindowGraphicsMode(lcu.gameflowPhase);
  const isGpuEffectsDisabled = !prefs.hardwareAcceleration;

  useEffect(() => {
    if (typeof document === "undefined") return;
    const rootEl = document.documentElement;
    rootEl.classList.toggle("app-minimized", graphics.shellClassName === "app-minimized");
    rootEl.classList.toggle("app-unfocused", graphics.shellClassName === "app-unfocused");
    rootEl.classList.toggle("gpu-effects-disabled", isGpuEffectsDisabled);
    return () => rootEl.classList.remove("app-minimized", "app-unfocused", "gpu-effects-disabled");
  }, [graphics.shellClassName, isGpuEffectsDisabled]);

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
  const hasNavigationState = navigationState !== null;
  const rankedPersistence = useMemo(
    () => ({ savedFilters: hasNavigationState ? { region: navigationState.rankedFilterRegion, tier: navigationState.rankedFilterTier, patch: navigationState.rankedFilterPatch ?? null } : undefined, onNavigationPatch: updateNavigationState }),
    [hasNavigationState, navigationState?.rankedFilterRegion, navigationState?.rankedFilterTier, navigationState?.rankedFilterPatch, updateNavigationState]
  );
  const arenaPersistence = useMemo(
    () => ({ savedFilters: hasNavigationState ? { patch: navigationState.arenaFilterPatch ?? null } : undefined, onNavigationPatch: updateNavigationState }),
    [hasNavigationState, navigationState?.arenaFilterPatch, updateNavigationState]
  );

  const patch48hProtection = preferences.patch48hProtection ?? true;
  const aram = useAram(activeTab === "aram", currentChampionId, committedLocale, aramPersistence, preferences.flashKey);
  const ranked = useRanked(activeTab === "ranked", preferences.flashKey, patch48hProtection, committedLocale, rankedPersistence);
  const arena = useArena(activeTab === "arena", patch48hProtection, committedLocale, arenaPersistence);
  useEffect(() => {
    patchChangeHandlersRef.current = [ranked.handlePatchProtectionChange, arena.handlePatchProtectionChange, aram.handlePatchProtectionChange];
  }, [ranked.handlePatchProtectionChange, arena.handlePatchProtectionChange, aram.handlePatchProtectionChange]);
  const handleInvalidateBuildsCache = useCallback(() => {
    ranked.invalidateCache();
    arena.invalidateCache();
    aram.invalidateCache();
  }, [ranked.invalidateCache, arena.invalidateCache, aram.invalidateCache]);
  useCacheClearInvalidation({ onInvalidateBuilds: handleInvalidateBuildsCache });
  const playerProfile = usePlayerProfile(lcu.summoner, committedLocale);

  const startupEnabled = forceStartupLoading ?? import.meta.env.MODE !== "test";
  const prefersReducedMotion = typeof window !== "undefined" && (window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false);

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
    const cur = lcuRef.current;
    if (!cur || isSpellsEditBlocked(cur)) return;
    const ordered = cur.orderedSpells;
    if (ordered.length < 2) return;
    if (ordered.some((spell) => spell.id === 4)) {
      prefs.updatePreference("flashKey", preferences.flashKey === "D" ? "F" : "D");
      return;
    }
    cur.setSpellsInverted((prev) => !prev);
    injectorIpc.injectSummonerSpells(ordered[1].id, ordered[0].id, cur.build?.champion_id ?? null).catch(() => {});
  }, [prefs.updatePreference, preferences.flashKey]);

  const hasOnboardingOverlay = !boot.isBooting && prefs.preferencesReady && (prefs.needsLanguageOnboarding || prefs.needsFlashOnboarding);

  const mainStyle = useMemo(
    () => (activeTab === "profile" ? ({ "--profile-ui-blur": `${effectiveProfileUiBlurPx}px` } as CSSProperties) : undefined),
    [activeTab, effectiveProfileUiBlurPx]
  );

  const nav = useAppNavigation({
    activeTab,
    setActiveTab: handleSelectTab,
    shortcutsEnabled: !boot.isBooting && prefs.preferencesReady && !hasOnboardingOverlay,
    ranked,
    arena,
    aram,
  });

  return (
    <I18nProvider locale={locale} onLocaleChange={prefs.changeLanguage}>
      <TooltipProvider>
        <main
        className={`container ${activeTab === "profile" ? "profile-active" : ""} ${
          profileBlurOff ? "profile-blur-off" : ""
        } ${hasProfileWallpaper ? "has-profile-wallpaper" : ""} ${graphics.shellClassName} ${
          isGpuEffectsDisabled ? "gpu-effects-disabled" : ""
        }`}
        style={mainStyle}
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
          isMaximized={windowControls.isMaximized}
          onMinimize={windowControls.minimizeWindow}
          onToggleMaximize={windowControls.toggleMaximizeWindow}
          onClose={windowControls.closeWindow}
          updateState={updater.updateState}
          onRestartUpdate={updater.installAndRestart}
          onOpenPortableRelease={updater.openPortableRelease}
          onDismissUpdate={updater.dismissUpdate}
        />

        <ShellErrorBoundary>
          <AppTabsViewport
            activeTab={activeTab}
            profileSubTab={nav.profileSubTab}
            onSelectProfileSubTab={nav.setProfileSubTab}
            isBooting={boot.isBooting}
            isBlockedByOverlay={hasOnboardingOverlay}
            disableTabTransitions={boot.isBooting || graphics.isZeroGpu || prefersReducedMotion}
            prefs={prefs} lcu={lcu} playerProfile={playerProfile} ranked={ranked} arena={arena} aram={aram} updater={updater}
            onInvertSpells={handleInvertSpells} onSelectTab={handleSelectTab}
          />

          <NavigationDock
            activeTab={activeTab}
            hasActiveChampSelect={lcu.champSelect !== null && !isInGamePhase(lcu.gameflowPhase)}
            onTabChange={handleSelectTab}
            onRankedClick={nav.handleRankedDockClick}
            onArenaClick={nav.handleArenaDockClick}
            onAramClick={nav.handleAramDockClick}
            aramIconSrc={resolveCachedAssetUrl(ARAM_DOCK_ICON_URL)}
          />

          {boot.isBooting ? (
            <StartupLoadingScreen progress={boot.progress} stageKey={boot.stageKey} isExiting={boot.isExiting} />
          ) : !prefs.preferencesReady ? null : prefs.needsLanguageOnboarding ? (
            <Suspense fallback={null}><LanguageOnboardingModal selectedLocale={locale} onSelectLocale={prefs.previewOnboardingLocale} onConfirm={prefs.confirmLanguageOnboarding} /></Suspense>
          ) : prefs.needsFlashOnboarding ? (
            <Suspense fallback={null}><FlashOnboardingModal selectedFlashKey={preferences.flashKey} onSelectFlashKey={prefs.previewOnboardingFlashKey} onConfirm={prefs.confirmFlashOnboarding} /></Suspense>
          ) : null}
        </ShellErrorBoundary>
      </main>
      </TooltipProvider>
    </I18nProvider>
  );
}

export default App;
