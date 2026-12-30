import { useEffect, useMemo } from "react";
import appIconUrl from "./assets/app-icon.png";
import { ARAM_DOCK_ICON_URL } from "./components/ui/NavigationDock";
import { StartupLoadingScreen } from "./components/ui/StartupLoadingScreen";
import { useAppBootstrap } from "./hooks/useAppBootstrap";
import { resolveCachedAssetUrl } from "./utils/assets";

export interface StartupBootstrapOverlayProps {
  preferencesReady: boolean;
  lcuInitialChecked: boolean;
  profileInitialReady: boolean;
  wallpaperVisible: boolean;
  backgroundSplashUrl?: string;
  reducedMotion: boolean;
  onComplete: () => void;
}

/**
 * Isolates `useAppBootstrap` and `StartupLoadingScreen` as a sibling to `AppTabsViewport`
 * so backend/asset/font progress ticks never re-render the main application shell.
 */
export function StartupBootstrapOverlay({
  preferencesReady,
  lcuInitialChecked,
  profileInitialReady,
  wallpaperVisible,
  backgroundSplashUrl,
  reducedMotion,
  onComplete,
}: StartupBootstrapOverlayProps) {
  const criticalImageUrls = useMemo(() => {
    const urls = [appIconUrl, resolveCachedAssetUrl(ARAM_DOCK_ICON_URL)];
    if (wallpaperVisible && backgroundSplashUrl) {
      urls.push(resolveCachedAssetUrl(backgroundSplashUrl));
    }
    return urls;
  }, [wallpaperVisible, backgroundSplashUrl]);

  const boot = useAppBootstrap({
    enabled: true,
    preferencesReady,
    lcuInitialChecked,
    profileInitialReady,
    criticalImageUrls,
    reducedMotion,
  });

  useEffect(() => {
    if (!boot.isBooting) onComplete();
  }, [boot.isBooting, onComplete]);

  if (!boot.isBooting) return null;
  return (
    <StartupLoadingScreen
      progress={boot.progress}
      stageKey={boot.stageKey}
      isExiting={boot.isExiting}
    />
  );
}
