import { memo } from "react";
import type { ChampionMasteryInfo } from "../../types";
import { useTranslation } from "../../i18n";
import { resolveCachedAssetUrl } from "../../utils/assets";
import { FavoriteStarButton } from "../../components/ui/FavoriteControls";
import { getChampionTierClass, getChampionTierLabel } from "../../components/ui/championTier";
import {
  computeMasteryProgressPercent,
  resolveChampionMetaTierForMode,
  type MergedProfileChampionMeta,
  type ProfileChampionTarget,
  type RecentPoolEntry,
} from "./profileHelpers";

interface ProfileMasteryCatalogCardProps {
  mastery: ChampionMasteryInfo;
  meta?: MergedProfileChampionMeta;
  isFavorite: boolean;
  recentStat?: RecentPoolEntry;
  onToggleFavoriteChampion?: (championId: number) => void;
  onSelectChampion?: (target: ProfileChampionTarget) => void;
}

export const ProfileMasteryCatalogCard = memo(function ProfileMasteryCatalogCard({
  mastery,
  meta,
  isFavorite,
  recentStat,
  onToggleFavoriteChampion,
  onSelectChampion,
}: ProfileMasteryCatalogCardProps) {
  const { t, formatNumber, formatRelativeTime } = useTranslation();
  const progressPct = computeMasteryProgressPercent(mastery);
  const lastPlayMs = mastery.last_play_time_ms ?? 0;
  const tokens = mastery.tokens_earned ?? 0;
  const markReq = mastery.mark_required_for_next_level ?? 0;
  const marksLabel =
    markReq > 0
      ? t("profile.masteriesMarksProgress", { earned: tokens, required: markReq })
      : tokens > 0
        ? t("profile.masteriesMarksCount", { earned: tokens })
        : null;
  const metaTier = resolveChampionMetaTierForMode(meta, "all");
  const showMetaBadge = metaTier !== null && metaTier <= 1;
  const canOpen = Boolean(onSelectChampion && mastery.champion_id > 0);

  return (
    <div className="mastery-catalog-card">
      <div className="mastery-catalog-top">
        <button
          type="button"
          className="mastery-catalog-main-btn"
          data-testid={`mastery-catalog-item-${mastery.champion_id}`}
          disabled={!canOpen}
          aria-label={t("profile.openRankedBuildAria", { name: mastery.champion_name })}
          onClick={() =>
            onSelectChampion?.({
              championId: mastery.champion_id,
              championName: mastery.champion_name,
              championIconUrl: mastery.champion_icon_url,
            })
          }
        >
          {mastery.champion_icon_url ? (
            <div className="dd-icon-frame mastery-champ-frame">
              <img
                src={resolveCachedAssetUrl(mastery.champion_icon_url)}
                alt={mastery.champion_name}
                className="mastery-champ-icon"
                loading="lazy"
                decoding="async"
              />
            </div>
          ) : (
            <div className="mastery-champ-placeholder">{mastery.champion_name.charAt(0)}</div>
          )}
          <div className="mastery-catalog-meta">
            <div className="mastery-catalog-name-line">
              <span className="mastery-catalog-name">{mastery.champion_name}</span>
              {showMetaBadge && (
                <span
                  className={`profile-meta-badge ${getChampionTierClass(metaTier)}`}
                  data-testid={`mastery-catalog-meta-${mastery.champion_id}`}
                  title={getChampionTierLabel(metaTier)}
                >
                  {metaTier === 0 ? "OP" : "T1"}
                </span>
              )}
            </div>
            <span className="mastery-catalog-points">
              {t("profile.pointsSuffix", { points: formatNumber(mastery.champion_points) })}
            </span>
          </div>
          <span className="mastery-level-pill">
            {t("profile.levelPrefix", { level: mastery.champion_level })}
          </span>
        </button>

        {onToggleFavoriteChampion && (
          <FavoriteStarButton
            championName={mastery.champion_name}
            isFavorite={isFavorite}
            championId={mastery.champion_id}
            onToggleFavoriteChampion={onToggleFavoriteChampion}
            testId={`mastery-catalog-fav-${mastery.champion_id}`}
          />
        )}
      </div>

      {(lastPlayMs > 0 || marksLabel || recentStat) && (
        <div className="mastery-catalog-foot">
          <span>{lastPlayMs > 0 ? formatRelativeTime(lastPlayMs) : ""}</span>
          <div className="mastery-catalog-foot-badges">
            {recentStat && (
              <span
                className={`mastery-catalog-wr${recentStat.winRate >= 55 ? " is-high" : recentStat.winRate < 45 ? " is-low" : ""}`}
                data-testid={`mastery-catalog-wr-${mastery.champion_id}`}
              >
                {t("profile.highlightSub", { games: recentStat.games, wr: recentStat.winRate })}
              </span>
            )}
            {marksLabel && <span className="mastery-catalog-marks">{marksLabel}</span>}
          </div>
        </div>
      )}

      {progressPct !== null && (
        <div
          className="mastery-progress-track"
          data-testid={`mastery-progress-${mastery.champion_id}`}
          title={t("profile.masteriesPointsToNext", {
            points: formatNumber(mastery.champion_points_until_next_level ?? 0),
          })}
        >
          <div className="mastery-progress-fill" style={{ width: `${progressPct}%` }} />
        </div>
      )}
    </div>
  );
});
