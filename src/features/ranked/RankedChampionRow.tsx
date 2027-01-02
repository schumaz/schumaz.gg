import { memo, useCallback } from "react";
import { useTranslation } from "../../i18n";
import type { RankedChampionEntry } from "../../types";
import { resolveCachedAssetUrl } from "../../utils/assets";
import { FavoriteStarButton } from "../../components/ui/FavoriteControls";
import { buildIconImg } from "../../components/ui/filterOptions";
import { getChampionTierClass, getChampionTierLabel } from "../../components/ui/championTier";
import type { LaneMetaItem, RankedSortBy } from "./rankedHelpers";

interface RankedChampionRowProps {
  champ: RankedChampionEntry;
  displayRank: number;
  isAllLanes: boolean;
  laneInfo: LaneMetaItem;
  sortBy: RankedSortBy;
  isFavorite: boolean;
  onToggleFavoriteChampion?: (championId: number) => void;
  onSelectChampion: (entry: RankedChampionEntry) => void;
  onHoverChampion?: (entry: RankedChampionEntry) => void;
  onLeaveChampion?: () => void;
}

export const RankedChampionRow = memo(function RankedChampionRow({
  champ,
  displayRank,
  isAllLanes,
  laneInfo,
  sortBy,
  isFavorite,
  onToggleFavoriteChampion,
  onSelectChampion,
  onHoverChampion,
  onLeaveChampion,
}: RankedChampionRowProps) {
  const { t } = useTranslation();

  const handleSelect = useCallback(() => {
    onSelectChampion(champ);
  }, [onSelectChampion, champ]);

  const handleMouseEnter = useCallback(() => {
    onHoverChampion?.(champ);
  }, [onHoverChampion, champ]);

  return (
    <div className="tierlist-champ-row">
      {onToggleFavoriteChampion && (
        <FavoriteStarButton
          championName={champ.name}
          championId={champ.id}
          isFavorite={isFavorite}
          onToggleFavoriteChampion={onToggleFavoriteChampion}
          testId={`ranked-fav-${champ.lane}-${champ.key}`}
        />
      )}
      <button
        type="button"
        className="tierlist-champ-row-main"
        onClick={handleSelect}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={onLeaveChampion}
        data-testid={`ranked-champ-${champ.lane}-${champ.key}`}
      >
        <span className="tierlist-rank-num">{displayRank > 0 ? `#${displayRank}` : "—"}</span>
        <div className="dd-icon-frame tierlist-champ-frame">
          <img
            src={resolveCachedAssetUrl(champ.icon_url)}
            alt={champ.name}
            className="tierlist-champ-avatar"
            loading="lazy"
            decoding="async"
          />
        </div>
        <span className="tierlist-champ-name">{champ.name}</span>

        <div className="tierlist-row-stats">
          {isAllLanes && (
            <span
              className="ranked-champ-lane-pill"
              title={
                champ.rank > 0
                  ? t("ranked.rankInLaneTitle", { rank: champ.rank, lane: laneInfo.shortLabel })
                  : laneInfo.shortLabel
              }
              data-testid={`ranked-champ-lane-${champ.lane}-${champ.key}`}
            >
              <span className="ranked-lane-icon-box" aria-hidden="true">
                {buildIconImg(laneInfo.iconUrl, `ranked-champ-lane-icon lane-${champ.lane}`)}
              </span>
              <span className="ranked-champ-lane-text">{laneInfo.shortLabel}</span>
            </span>
          )}
          {champ.win_rate !== null && champ.win_rate !== undefined && (
            <span className={`stat-pill ${sortBy === "win_rate" ? "is-sort-active" : ""}`}>
              <span className="stat-pill-label">WR</span>
              <span
                className={`stat-pill-val ${champ.win_rate >= 52 ? "is-high" : champ.win_rate < 48 ? "is-low" : ""}`}
              >
                {champ.win_rate.toFixed(1)}%
              </span>
            </span>
          )}
          {champ.pick_rate !== null && champ.pick_rate !== undefined && (
            <span className={`stat-pill ${sortBy === "pick_rate" ? "is-sort-active" : ""}`}>
              <span className="stat-pill-label">PR</span>
              <span className="stat-pill-val">{champ.pick_rate.toFixed(1)}%</span>
            </span>
          )}
          {champ.ban_rate !== null && champ.ban_rate !== undefined && (
            <span className={`stat-pill ${sortBy === "ban_rate" ? "is-sort-active" : ""}`}>
              <span className="stat-pill-label">BR</span>
              <span className="stat-pill-val">{champ.ban_rate.toFixed(1)}%</span>
            </span>
          )}
          <span className={`tier-pill ${getChampionTierClass(champ.tier)}`}>
            {getChampionTierLabel(champ.tier)}
          </span>
        </div>
      </button>
    </div>
  );
});
