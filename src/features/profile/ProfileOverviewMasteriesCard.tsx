import { memo } from "react";
import type { ChampionMasteryInfo, PlayerProfile } from "../../types";
import { useTranslation } from "../../i18n";
import { resolveCachedAssetUrl } from "../../utils/assets";
import { FavoriteStarButton } from "../../components/ui/FavoriteControls";
import { getChampionTierClass, getChampionTierLabel } from "../../components/ui/championTier";
import {
  computeMasteryProgressPercent,
  getOpenBuildAriaKey,
  resolveChampionMetaTierForMode,
  type MergedProfileChampionMeta,
  type ProfileChampionTarget,
} from "./profileHelpers";

interface ProfileOverviewMasteriesCardProps {
  profile: PlayerProfile | null;
  allMasteries: ChampionMasteryInfo[];
  favoriteChampionIds?: ReadonlySet<number>;
  onToggleFavoriteChampion?: (championId: number) => void;
  championMetaMap?: ReadonlyMap<number, MergedProfileChampionMeta>;
  onGoToMasteries?: () => void;
  onOpenChampionBuild?: (target: ProfileChampionTarget) => void;
}

export const ProfileOverviewMasteriesCard = memo(function ProfileOverviewMasteriesCard({
  profile,
  allMasteries,
  favoriteChampionIds,
  onToggleFavoriteChampion,
  championMetaMap,
  onGoToMasteries,
  onOpenChampionBuild,
}: ProfileOverviewMasteriesCardProps) {
  const { t, formatNumber } = useTranslation();
  const topMasteries = (profile?.top_masteries ?? []).slice(0, 3);
  const totalCount = allMasteries.length || topMasteries.length;

  return (
    <section className="card profile-section-card profile-masteries-card" data-testid="top-masteries-card">
      <div className="profile-card-header">
        <h3>{t("profile.topMasteriesTitle")}</h3>
        {onGoToMasteries && totalCount > 0 ? (
          <button
            type="button"
            className="mastery-view-all-btn"
            data-testid="view-all-masteries-btn"
            onClick={onGoToMasteries}
          >
            {t("profile.viewAllMasteries", { count: totalCount })}
          </button>
        ) : (
          <span className="profile-card-subtitle">{t("profile.topMasteriesSubtitle")}</span>
        )}
      </div>

      {topMasteries.length > 0 ? (
        <div className="mastery-list">
          {topMasteries.map((mastery, idx) => {
            const target: ProfileChampionTarget = {
              championId: mastery.champion_id,
              championName: mastery.champion_name,
              championIconUrl: mastery.champion_icon_url,
            };
            const canOpen = Boolean(onOpenChampionBuild && target.championId > 0);
            const label = canOpen ? t(getOpenBuildAriaKey(target.gameModeKey), { name: target.championName }) : undefined;
            const progressPct = computeMasteryProgressPercent(mastery);
            const meta = championMetaMap?.get(mastery.champion_id);
            const metaTier = resolveChampionMetaTierForMode(meta, "all");
            const showMetaBadge = metaTier !== null && metaTier <= 1;
            const isFavorite = favoriteChampionIds?.has(mastery.champion_id) ?? meta?.isFavorite ?? false;

            return (
              <div key={mastery.champion_id} className="mastery-row-wrap">
                <button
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
                      <img src={resolveCachedAssetUrl(mastery.champion_icon_url)} alt={mastery.champion_name} className="mastery-champ-icon" decoding="async" />
                    </div>
                  ) : (
                    <div className="mastery-champ-placeholder">{mastery.champion_name.charAt(0)}</div>
                  )}
                  <div className="mastery-info">
                    <div className="overview-pool-title-line">
                      <span className="mastery-champ-name">{mastery.champion_name}</span>
                      {showMetaBadge && (
                        <span
                          className={`profile-meta-badge ${getChampionTierClass(metaTier)}`}
                          data-testid={`mastery-meta-badge-${mastery.champion_id}`}
                          title={getChampionTierLabel(metaTier)}
                        >
                          {metaTier === 0 ? "OP" : "T1"}
                        </span>
                      )}
                    </div>
                    <span className="mastery-points">
                      {t("profile.pointsSuffix", { points: formatNumber(mastery.champion_points) })}
                    </span>
                    {progressPct !== null && (
                      <div className="overview-mastery-progress" aria-hidden="true" data-testid={`overview-mastery-progress-${mastery.champion_id}`}>
                        <div className="overview-mastery-progress-fill" style={{ width: `${progressPct}%` }} />
                      </div>
                    )}
                  </div>
                  <span className="mastery-level-pill">
                    {t("profile.levelPrefix", { level: mastery.champion_level })}
                  </span>
                </button>
                {onToggleFavoriteChampion && (
                  <FavoriteStarButton
                    championName={mastery.champion_name}
                    isFavorite={isFavorite}
                    onToggle={() => onToggleFavoriteChampion(mastery.champion_id)}
                    testId={`mastery-fav-btn-${mastery.champion_id}`}
                  />
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <p className="text-muted">{t("profile.noMasteries")}</p>
      )}
    </section>
  );
});
