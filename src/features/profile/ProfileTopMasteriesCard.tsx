import { memo } from "react";
import { PlayerProfile } from "../../types";
import { useTranslation } from "../../i18n";
import { resolveCachedAssetUrl } from "../../utils/assets";
import { getOpenBuildAriaKey, type ProfileChampionTarget } from "./profileHelpers";

interface ProfileTopMasteriesCardProps {
  profile: PlayerProfile | null;
  allMasteriesCount?: number;
  onOpenAllMasteries?: () => void;
  onOpenChampionBuild?: (target: ProfileChampionTarget) => void;
}

export const ProfileTopMasteriesCard = memo(function ProfileTopMasteriesCard({
  profile,
  allMasteriesCount,
  onOpenAllMasteries,
  onOpenChampionBuild,
}: ProfileTopMasteriesCardProps) {
  const { t, formatNumber } = useTranslation();
  const totalCount = allMasteriesCount ?? profile?.top_masteries.length ?? 0;

  return (
    <section
      className="card profile-section-card profile-masteries-card"
      data-testid="top-masteries-card"
    >
      <div className="profile-card-header">
        <h3>{t("profile.topMasteriesTitle")}</h3>
        {onOpenAllMasteries && totalCount > 0 ? (
          <button
            type="button"
            className="mastery-view-all-btn"
            data-testid="view-all-masteries-btn"
            onClick={onOpenAllMasteries}
          >
            {t("profile.viewAllMasteries", { count: totalCount })}
          </button>
        ) : (
          <span className="profile-card-subtitle">{t("profile.topMasteriesSubtitle")}</span>
        )}
      </div>

      {profile && profile.top_masteries.length > 0 ? (
        <div className="mastery-list">
          {profile.top_masteries.map((mastery, idx) => {
            const target: ProfileChampionTarget = {
              championId: mastery.champion_id,
              championName: mastery.champion_name,
              championIconUrl: mastery.champion_icon_url,
            };
            const canOpen = Boolean(onOpenChampionBuild && target.championId > 0);
            const label = canOpen
              ? t(getOpenBuildAriaKey(target.gameModeKey), { name: target.championName })
              : undefined;

            return (
              <button
                key={mastery.champion_id}
                type="button"
                className={`mastery-row mastery-row-btn${canOpen ? " is-clickable" : ""}`}
                disabled={!canOpen}
                aria-label={label}
                title={label}
                onClick={canOpen ? () => onOpenChampionBuild?.(target) : undefined}
                data-testid={`mastery-item-${idx + 1}`}
              >
                <span className={`mastery-rank rank-${idx + 1}`}>#{idx + 1}</span>
                {mastery.champion_icon_url ? (
                  <div className="dd-icon-frame mastery-champ-frame">
                    <img
                      src={resolveCachedAssetUrl(mastery.champion_icon_url)}
                      alt={mastery.champion_name}
                      className="mastery-champ-icon"
                      decoding="async"
                    />
                  </div>
                ) : (
                  <div className="mastery-champ-placeholder">
                    {mastery.champion_name.charAt(0)}
                  </div>
                )}
                <div className="mastery-info">
                  <span className="mastery-champ-name">{mastery.champion_name}</span>
                  <span className="mastery-points">
                    {t("profile.pointsSuffix", { points: formatNumber(mastery.champion_points) })}
                  </span>
                </div>
                <span className="mastery-level-pill">
                  {t("profile.levelPrefix", { level: mastery.champion_level })}
                </span>
              </button>
            );
          })}
        </div>
      ) : (
        <p className="text-muted">{t("profile.noMasteries")}</p>
      )}
    </section>
  );
});
