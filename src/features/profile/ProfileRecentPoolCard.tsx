import { memo } from "react";
import { createPortal } from "react-dom";
import type { RankedLane } from "../../types";
import { useTranslation } from "../../i18n";
import { resolveCachedAssetUrl } from "../../utils/assets";
import { FavoriteStarButton } from "../../components/ui/FavoriteControls";
import { getChampionTierClass, getChampionTierLabel } from "../../components/ui/championTier";
import { useAnchoredPopover } from "../../components/ui/useAnchoredPopover";
import {
  getOpenBuildAriaKey,
  resolveChampionMetaTierForMode,
  type LaneDistributionEntry,
  type MergedProfileChampionMeta,
  type ProfileChampionTarget,
  type RecentPoolEntry,
} from "./profileHelpers";

interface ProfileRecentPoolCardProps {
  recentPool: RecentPoolEntry[];
  laneDistribution: LaneDistributionEntry[];
  activeMode?: string;
  favoriteChampionIds?: ReadonlySet<number>;
  onToggleFavoriteChampion?: (championId: number) => void;
  championMetaMap?: ReadonlyMap<number, MergedProfileChampionMeta>;
  onOpenChampionBuild?: (target: ProfileChampionTarget) => void;
}

const LANE_LABEL_KEY: Record<
  RankedLane,
  "filters.lanes.topShort" | "filters.lanes.jungleShort" | "filters.lanes.midShort" | "filters.lanes.adcShort" | "filters.lanes.supportShort"
> = {
  top: "filters.lanes.topShort",
  jungle: "filters.lanes.jungleShort",
  mid: "filters.lanes.midShort",
  adc: "filters.lanes.adcShort",
  support: "filters.lanes.supportShort",
};

export const ProfileRecentPoolCard = memo(function ProfileRecentPoolCard({
  recentPool,
  laneDistribution,
  activeMode,
  favoriteChampionIds,
  onToggleFavoriteChampion,
  championMetaMap,
  onOpenChampionBuild,
}: ProfileRecentPoolCardProps) {
  const { t } = useTranslation();
  const rolesPopover = useAnchoredPopover({
    preferredWidth: 268,
    fallbackHeight: 170,
    align: "right",
    resetKey: activeMode ?? "all",
  });
  const topLane = laneDistribution[0] ?? null;

  return (
    <section className="card profile-section-card profile-recent-pool-card" data-testid="recent-pool-card">
      <div className="profile-card-header">
        <h3>{t("profile.recentPoolTitle")}</h3>
        <div className="overview-header-actions">
          {topLane && (
            <div className="roles-popover-wrap" ref={rolesPopover.wrapRef}>
              <button
                ref={rolesPopover.triggerRef}
                type="button"
                className={`overview-roles-trigger${rolesPopover.open ? " is-open" : ""}`}
                data-testid="roles-popover-trigger"
                aria-expanded={rolesPopover.open}
                aria-haspopup="dialog"
                aria-controls={rolesPopover.open ? rolesPopover.popoverId : undefined}
                onClick={rolesPopover.togglePopover}
              >
                <span className={`lane-dist-dot lane-${topLane.lane}`} />
                <span>{t("profile.laneDistributionTitle")}</span>
                <svg className="roles-trigger-chevron" viewBox="0 0 12 12" width="11" height="11" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M3 4.5l3 3 3-3" />
                </svg>
              </button>
            </div>
          )}
          {recentPool.length > 0 && (
            <span className="profile-card-subtitle">
              {t("profile.recentPoolSubtitle", { count: recentPool.length })}
            </span>
          )}
        </div>
      </div>

      {recentPool.length > 0 ? (
        <div className="overview-pool-list" data-testid="recent-pool-list">
          {recentPool.map((entry) => {
            const meta = championMetaMap?.get(entry.championId);
            const modeForMeta = activeMode && activeMode !== "all" ? activeMode : entry.primaryGameModeKey;
            const metaTier = resolveChampionMetaTierForMode(meta, modeForMeta);
            const showMetaBadge = metaTier !== null && metaTier <= 1;
            const isFavorite = favoriteChampionIds?.has(entry.championId) ?? meta?.isFavorite ?? false;
            const target: ProfileChampionTarget = {
              championId: entry.championId,
              championName: entry.championName,
              championIconUrl: entry.championIconUrl,
              gameModeKey: modeForMeta,
            };
            const canOpen = Boolean(onOpenChampionBuild && entry.championId > 0);
            const openLabel = canOpen
              ? t(getOpenBuildAriaKey(target.gameModeKey), { name: entry.championName })
              : undefined;
            const kdaText =
              entry.kdaRatio === null
                ? t("profile.perfectKda")
                : t("profile.kdaRatio", { ratio: entry.kdaRatio.toFixed(1) });

            return (
              <div key={entry.championId} className="overview-pool-row" data-testid={`recent-pool-item-${entry.championId}`}>
                <button
                  type="button"
                  className={`overview-pool-main-btn${canOpen ? " is-clickable" : ""}`}
                  disabled={!canOpen}
                  aria-label={openLabel}
                  title={openLabel}
                  onClick={canOpen ? () => onOpenChampionBuild?.(target) : undefined}
                >
                  {entry.championIconUrl ? (
                    <div className="dd-icon-frame overview-pool-frame">
                      <img src={resolveCachedAssetUrl(entry.championIconUrl)} alt={entry.championName} className="overview-pool-icon" decoding="async" />
                    </div>
                  ) : (
                    <div className="overview-pool-placeholder">{entry.championName.charAt(0)}</div>
                  )}
                  <div className="overview-pool-info">
                    <div className="overview-pool-title-line">
                      <span className="overview-pool-name">{entry.championName}</span>
                      {showMetaBadge && (
                        <span
                          className={`profile-meta-badge ${getChampionTierClass(metaTier)}`}
                          data-testid={`pool-meta-badge-${entry.championId}`}
                          title={getChampionTierLabel(metaTier)}
                        >
                          {metaTier === 0 ? "OP" : "T1"}
                        </span>
                      )}
                    </div>
                    <span className="overview-pool-sub">
                      {entry.games} {entry.games === 1 ? t("common.gamesSingular") : t("common.gamesPlural")} · {kdaText}
                    </span>
                  </div>
                  <span className={`overview-pool-wr${entry.winRate >= 55 ? " is-high" : entry.winRate < 45 ? " is-low" : ""}`}>
                    {entry.winRate}%
                  </span>
                </button>
                {onToggleFavoriteChampion && (
                  <FavoriteStarButton
                    championName={entry.championName}
                    isFavorite={isFavorite}
                    onToggle={() => onToggleFavoriteChampion(entry.championId)}
                    testId={`pool-fav-btn-${entry.championId}`}
                  />
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <p className="text-muted">{t("profile.noRecentPool")}</p>
      )}

      {rolesPopover.open &&
        laneDistribution.length > 0 &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={rolesPopover.panelRef}
            id={rolesPopover.popoverId}
            role="dialog"
            aria-label={t("profile.laneDistributionTitle")}
            className={`overview-roles-popover${rolesPopover.isPositioned ? " is-positioned" : ""}`}
            style={rolesPopover.portalStyle}
            data-testid="lane-distribution-bar"
          >
            <div className="overview-roles-popover-header">
              <span className="overview-sub-heading">{t("profile.laneDistributionTitle")}</span>
            </div>
            <div className="lane-dist-track" aria-hidden="true">
              {laneDistribution.map((item) => (
                <div
                  key={item.lane}
                  className={`lane-dist-seg lane-${item.lane}`}
                  style={{ width: `${Math.max(6, item.sharePercent)}%` }}
                />
              ))}
            </div>
            <div className="overview-roles-popover-list">
              {laneDistribution.map((item) => (
                <div key={item.lane} className="overview-roles-popover-row" data-testid={`lane-chip-${item.lane}`}>
                  <span className={`lane-dist-dot lane-${item.lane}`} />
                  <span className="overview-roles-lane-name">{t(LANE_LABEL_KEY[item.lane])}</span>
                  <span className="overview-roles-lane-sub">
                    {t("profile.highlightSub", { games: item.games, wr: item.winRate })}
                  </span>
                  <strong className="overview-roles-lane-pct">{item.sharePercent}%</strong>
                </div>
              ))}
            </div>
          </div>,
          document.body
        )}
    </section>
  );
});
