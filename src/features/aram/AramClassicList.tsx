import { memo, useCallback } from "react";
import { useTranslation } from "../../i18n";
import type { AramChampionRank } from "../../types";
import { resolveCachedAssetUrl } from "../../utils/assets";
import { FavoriteStarButton } from "../../components/ui/FavoriteControls";
import { ListSkeleton, LoadingDots } from "../../components/ui/LoadingIndicators";
import { AramSortBy, getChampionTierClass, getChampionTierLabel } from "./aramHelpers";

interface AramClassicChampionRowProps {
  champ: AramChampionRank;
  displayRank: number;
  sortBy: AramSortBy;
  isFavorite: boolean;
  onToggleFavoriteChampion?: (championId: number) => void;
  onSelectChampion?: (champ: AramChampionRank) => void;
  onHoverChampion?: (champ: AramChampionRank) => void;
  onLeaveChampion?: () => void;
}

export const AramClassicChampionRow = memo(function AramClassicChampionRow({
  champ,
  displayRank,
  sortBy,
  isFavorite,
  onToggleFavoriteChampion,
  onSelectChampion,
  onHoverChampion,
  onLeaveChampion,
}: AramClassicChampionRowProps) {
  const handleSelect = useCallback(() => {
    onSelectChampion?.(champ);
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
          testId={`aram-classic-fav-${champ.key}`}
        />
      )}
      <button
        type="button"
        className="tierlist-champ-row-main"
        onClick={handleSelect}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={onLeaveChampion}
        data-testid={`aram-classic-champ-${champ.key}`}
      >
        <span className="tierlist-rank-num">#{displayRank}</span>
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
          <span className={`tier-pill ${getChampionTierClass(champ.tier)}`}>
            {getChampionTierLabel(champ.tier)}
          </span>
        </div>
      </button>
    </div>
  );
});

interface AramClassicListBodyProps {
  hasChampions: boolean;
  filteredAramChampions: AramChampionRank[];
  isLoadingList: boolean;
  listError: string | null;
  deferredSearch: string;
  tierFilter: string;
  sortBy: AramSortBy;
  favoritesOnly: boolean;
  favoriteChampionIds: ReadonlySet<number>;
  onToggleFavoriteChampion?: (championId: number) => void;
  onSelectChampion?: (champ: AramChampionRank) => void;
  onHoverChampion?: (champ: AramChampionRank) => void;
  onLeaveChampion?: () => void;
  onListScroll?: () => void;
  onRetry: () => void;
}

export const AramClassicListBody = memo(function AramClassicListBody({
  hasChampions,
  filteredAramChampions,
  isLoadingList,
  listError,
  deferredSearch,
  tierFilter,
  sortBy,
  favoritesOnly,
  favoriteChampionIds,
  onToggleFavoriteChampion,
  onSelectChampion,
  onHoverChampion,
  onLeaveChampion,
  onListScroll,
  onRetry,
}: AramClassicListBodyProps) {
  const { t } = useTranslation();

  return (
    <div className="card tierlist-list-card aram-classic-list-card">
      {isLoadingList && !hasChampions ? (
        <div className="loading-skeleton-shell" data-testid="aram-classic-loading">
          <div className="loading-banner">
            <div className="spinner" />
            <span>{t("aram.loadingRanking")}</span>
            <LoadingDots size="sm" testId="aram-classic-loading-dots" />
          </div>
          <ListSkeleton rows={7} variant="aram" testId="aram-classic-skeleton" />
        </div>
      ) : listError && !hasChampions ? (
        <div className="tierlist-state-box">
          <span className="tierlist-error-text">{listError}</span>
          <button type="button" className="tierlist-retry-btn" onClick={onRetry}>
            {t("common.retry")}
          </button>
        </div>
      ) : filteredAramChampions.length === 0 ? (
        <div className="tierlist-state-box">
          <span>
            {favoritesOnly && favoriteChampionIds.size === 0
              ? t("favorites.emptyList")
              : favoritesOnly
              ? t("favorites.emptyFiltered")
              : deferredSearch.trim()
              ? t("aram.noChampFoundSearch", { query: deferredSearch })
              : tierFilter !== "all"
              ? t("aram.noChampFoundTier")
              : t("aram.noChampFound")}
          </span>
        </div>
      ) : (
        <div className="tierlist-list-scroll aram-classic-list" onScroll={onListScroll} data-testid="aram-classic-list">
          {filteredAramChampions.map((champ, index) => (
            <AramClassicChampionRow
              key={champ.id}
              champ={champ}
              displayRank={sortBy === "default" ? champ.rank : index + 1}
              sortBy={sortBy}
              isFavorite={favoriteChampionIds.has(champ.id)}
              onToggleFavoriteChampion={onToggleFavoriteChampion}
              onSelectChampion={onSelectChampion}
              onHoverChampion={onHoverChampion}
              onLeaveChampion={onLeaveChampion}
            />
          ))}
        </div>
      )}
    </div>
  );
});
