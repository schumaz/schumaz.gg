import { useCallback, useEffect, useRef, useState } from "react";
import type { ActiveTab } from "./types";
import { DOCK_TAB_ORDER } from "./components/ui/NavigationDock";
import { focusActiveSearchInput } from "./components/ui/searchInputFocus";
import { useDesktopShortcuts } from "./hooks/useDesktopShortcuts";
import type { ProfileSubTab } from "./features/profile";
import type { useAram } from "./features/aram";
import type { useArena } from "./features/arena";
import type { useRanked } from "./features/ranked";

interface UseAppNavigationParams {
  activeTab: ActiveTab;
  setActiveTab: (tab: ActiveTab) => void;
  shortcutsEnabled: boolean;
  ranked: ReturnType<typeof useRanked>;
  arena: ReturnType<typeof useArena>;
  aram: ReturnType<typeof useAram>;
}

/**
 * Coordinates dock tab clicks and global desktop shortcuts across Profile, Ranked, Arena, and ARAM views.
 */
export function useAppNavigation({
  activeTab,
  setActiveTab,
  shortcutsEnabled,
  ranked,
  arena,
  aram,
}: UseAppNavigationParams) {
  const [profileSubTab, setProfileSubTab] = useState<ProfileSubTab>("overview");
  const rankedSelectedChampRef = useRef(ranked.selectedChampion);
  const arenaSelectedChampRef = useRef(arena.selectedChampion);

  useEffect(() => {
    rankedSelectedChampRef.current = ranked.selectedChampion;
    arenaSelectedChampRef.current = arena.selectedChampion;
  }, [ranked.selectedChampion, arena.selectedChampion]);

  const handleProfileDockClick = useCallback(() => {
    const wasAlreadyOnProfile = activeTab === "profile";
    setActiveTab("profile");
    if (wasAlreadyOnProfile && profileSubTab !== "overview") setProfileSubTab("overview");
  }, [activeTab, setActiveTab, profileSubTab]);

  const handleAramDockClick = useCallback(() => {
    const wasAlreadyOnAram = activeTab === "aram";
    setActiveTab("aram");
    aram.handleAramDockClick(wasAlreadyOnAram);
  }, [activeTab, setActiveTab, aram.handleAramDockClick]);

  const handleRankedDockClick = useCallback(() => {
    const wasAlreadyOnRanked = activeTab === "ranked";
    setActiveTab("ranked");
    if (wasAlreadyOnRanked && rankedSelectedChampRef.current) ranked.clearSelectedChampion();
  }, [activeTab, setActiveTab, ranked.clearSelectedChampion]);

  const handleArenaDockClick = useCallback(() => {
    const wasAlreadyOnArena = activeTab === "arena";
    setActiveTab("arena");
    if (wasAlreadyOnArena && arenaSelectedChampRef.current) arena.clearSelectedChampion();
  }, [activeTab, setActiveTab, arena.clearSelectedChampion]);

  const handleSelectTabByIndex = useCallback(
    (index: number) => {
      const targetTab = DOCK_TAB_ORDER[index];
      if (!targetTab) return;
      if (targetTab === "profile") handleProfileDockClick();
      else if (targetTab === "ranked") handleRankedDockClick();
      else if (targetTab === "arena") handleArenaDockClick();
      else if (targetTab === "aram") handleAramDockClick();
      else setActiveTab(targetTab);
    },
    [setActiveTab, handleProfileDockClick, handleRankedDockClick, handleArenaDockClick, handleAramDockClick]
  );

  const handleBackToTierList = useCallback(() => {
    if (activeTab === "profile" && profileSubTab !== "overview") {
      setProfileSubTab("overview");
      return true;
    }
    if (activeTab === "ranked" && rankedSelectedChampRef.current) {
      ranked.clearSelectedChampion();
      return true;
    }
    if (activeTab === "arena" && arenaSelectedChampRef.current) {
      arena.clearSelectedChampion();
      return true;
    }
    if (activeTab === "aram" && !aram.showChooser && aram.savedMode === "aram" && aram.selectedClassicChampion) {
      aram.clearSelectedClassicChampion();
      return true;
    }
    if (
      activeTab === "aram" &&
      !aram.showChooser &&
      aram.savedMode === "aram_mayhem" &&
      aram.selectedChampionKey &&
      aram.mayhemPanel === "build"
    ) {
      aram.setMayhemPanel("augments");
      return true;
    }
    return false;
  }, [
    activeTab,
    profileSubTab,
    ranked.clearSelectedChampion,
    arena.clearSelectedChampion,
    aram.showChooser, aram.savedMode, aram.selectedClassicChampion, aram.clearSelectedClassicChampion,
    aram.selectedChampionKey, aram.mayhemPanel, aram.setMayhemPanel,
  ]);

  useDesktopShortcuts({
    enabled: shortcutsEnabled,
    onSelectTabIndex: handleSelectTabByIndex,
    onFocusSearch: focusActiveSearchInput,
    onBackToTierList: handleBackToTierList,
  });

  return { profileSubTab, setProfileSubTab, handleProfileDockClick, handleRankedDockClick, handleArenaDockClick, handleAramDockClick };
}
