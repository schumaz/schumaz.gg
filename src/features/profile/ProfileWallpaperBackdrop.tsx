import { memo, useEffect, useState } from "react";
import { PlayerProfile, SummonerInfo } from "../../types";
import { resolveCachedAssetUrl } from "../../utils/assets";

interface ProfileWallpaperBackdropProps {
  activeTab: string;
  summoner: SummonerInfo | null;
  profile: PlayerProfile | null;
  wallpaperVisible: boolean;
}

export const ProfileWallpaperBackdrop = memo(function ProfileWallpaperBackdrop({
  activeTab,
  summoner,
  profile,
  wallpaperVisible,
}: ProfileWallpaperBackdropProps) {
  const [splashFallbackUsed, setSplashFallbackUsed] = useState(false);
  const [splashBroken, setSplashBroken] = useState(false);

  useEffect(() => {
    setSplashFallbackUsed(false);
    setSplashBroken(false);
  }, [profile?.background_splash_url]);

  const activeSplashUrl = splashFallbackUsed
    ? profile?.background_splash_fallback_url || ""
    : profile?.background_splash_url || "";
  const resolvedActiveSplashUrl = resolveCachedAssetUrl(activeSplashUrl);
  const displaySummoner = summoner ?? profile?.summoner ?? null;

  const hasValidWallpaper =
    Boolean(displaySummoner) &&
    wallpaperVisible &&
    Boolean(resolvedActiveSplashUrl) &&
    !splashBroken;

  if (!hasValidWallpaper) {
    return null;
  }

  return (
    <div
      className={`profile-wallpaper-backdrop${activeTab === "profile" ? "" : " is-hidden"}`}
      data-testid="profile-wallpaper"
      aria-hidden="true"
    >
      <img
        src={resolvedActiveSplashUrl}
        alt=""
        aria-hidden="true"
        decoding="async"
        fetchPriority="high"
        className="profile-wallpaper-img"
        onError={() => {
          if (
            !splashFallbackUsed &&
            profile?.background_splash_fallback_url &&
            profile.background_splash_fallback_url !== activeSplashUrl
          ) {
            setSplashFallbackUsed(true);
          } else {
            setSplashBroken(true);
          }
        }}
      />
      <div className="profile-wallpaper-scrim" />
    </div>
  );
});
