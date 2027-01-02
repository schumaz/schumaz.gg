import { memo, useCallback } from "react";
import { useTranslation } from "../../i18n";
import type { ArenaChampionEntry } from "../../types";
import { resolveCachedAssetUrl } from "../../utils/assets";
import { FavoriteStarButton } from "../../components/ui/FavoriteControls";
import { getChampionTierClass, getChampionTierLabel } from "../../components/ui/championTier";
import type { ArenaSortBy } from "./arenaHelpers";

interface ArenaChampionRowProps {
  champ: ArenaChampionEntry;
  displayRank: number;
  sortBy: ArenaSortBy;
  isFavorite: boolean;
  onToggleFavoriteChampion?: (championId: number) => void;
  onSelectChampion: (entry: ArenaChampionEntry) => void;
  onHoverChampion?: (entry: ArenaChampionEntry) => void;
  onLeaveChampion?: () => void;
}

export const ArenaChampionRow = memo(function ArenaChampionRow({
  champ,
  displayRank,
  sortBy,
  isFavorite,
  onToggleFavoriteChampion,
  onSelectChampion,
  onHoverChampion,
  onLeaveChampion,
}: ArenaChampionRowProps) {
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
          testId={`arena-fav-${champ.key}`}
        />
      )}
      <button
        type="button"
        className="tierlist-champ-row-main"
        onClick={handleSelect}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={onLeaveChampion}
        data-testid={`arena-champ-${champ.key}`}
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
          {champ.win_rate !== null && champ.win_rate !== undefined && (
            <span className={`stat-pill ${sortBy === "win_rate" ? "is-sort-active" : ""}`}>
              <span className="stat-pill-label">{t("arenaTab.top3Label")}</span>
              <span
                className={`stat-pill-val ${champ.win_rate >= 53 ? "is-high" : champ.win_rate < 47 ? "is-low" : ""}`}
              >
                {champ.win_rate.toFixed(1)}%
              </span>
            </span>
          )}
          {champ.first_place_rate !== null && champ.first_place_rate !== undefined && (
            <span className={`stat-pill ${sortBy === "first_place_rate" ? "is-sort-active" : ""}`}>
              <span className="stat-pill-label">{t("arenaTab.firstPlaceLabel")}</span>
              <span className={`stat-pill-val ${champ.first_place_rate >= 15 ? "is-accent" : ""}`}>
                {champ.first_place_rate.toFixed(1)}%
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
