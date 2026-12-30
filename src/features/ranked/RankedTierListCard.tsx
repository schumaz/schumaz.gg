import { memo } from "react";
import { useTranslation } from "../../i18n";
import { RankedChampionEntry, RankedLane, RankedTierListResponse } from "../../types";
import { buildIconImg } from "../../components/ui/filterOptions";
import { ListSkeleton, LoadingDots } from "../../components/ui/LoadingIndicators";
import { getChampionTierClass, getChampionTierLabel } from "../../components/ui/championTier";
import { RankedLaneFilter } from "./rankedStorage";
import { LaneMetaItem, RankedSortBy, TierGroup } from "./rankedHelpers";
import { RankedChampionRow } from "./RankedChampionRow";

const EMPTY_CHAMPIONS: RankedChampionEntry[] = [];
const EMPTY_FAVORITES: ReadonlySet<number> = new Set();

interface RankedTierListCardProps {
  tierLoading: boolean;
  tierData: RankedTierListResponse | null;
  tierError: string | null;
  tierGroups: TierGroup[];
  sortBy?: RankedSortBy;
  sortedChampions?: RankedChampionEntry[];
  search: string;
  tierFilter: string;
  favoritesOnly?: boolean;
  favoriteChampionIds?: ReadonlySet<number>;
  onToggleFavoriteChampion?: (championId: number) => void;
  laneFilter: RankedLaneFilter;
  isAllLanes: boolean;
  activeLaneMeta: LaneMetaItem | null;
  laneMeta: Record<RankedLane, LaneMetaItem>;
  onSelectChampion: (entry: RankedChampionEntry) => void;
  onRetryTierList: () => void;
}

export const RankedTierListCard = memo(function RankedTierListCard({
  tierLoading,
  tierData,
  tierError,
  tierGroups,
  sortBy = "default",
  sortedChampions = EMPTY_CHAMPIONS,
  search,
  tierFilter,
  favoritesOnly = false,
  favoriteChampionIds = EMPTY_FAVORITES,
  onToggleFavoriteChampion,
  laneFilter,
  isAllLanes,
  activeLaneMeta,
  laneMeta,
  onSelectChampion,
  onRetryTierList,
}: RankedTierListCardProps) {
  const { t } = useTranslation();

  const renderTierGroups = (groups: TierGroup[], scopeKey: string) => {
    let runningGlobalRank = 0;
    return groups.map((group) => (
      <div
        key={`${scopeKey}-tier-${group.tier}`}
        className="tierlist-tier-group"
        data-testid={`ranked-tier-group-${scopeKey}-${group.tier}`}
      >
        <div className="tierlist-tier-group-header">
          <span className={`tier-pill ${getChampionTierClass(group.tier)}`}>
            {getChampionTierLabel(group.tier)}
          </span>
          <span className="tierlist-tier-group-count">
            {group.items.length}{" "}
            {group.items.length === 1 ? t("common.championSingular") : t("common.championPlural")}
          </span>
        </div>

        <div className="tierlist-tier-rows">
          {group.items.map((champ) => {
            runningGlobalRank += 1;
            const displayRank = isAllLanes
              ? (champ.overall_rank ?? 0) > 0
                ? champ.overall_rank
                : runningGlobalRank
              : champ.rank;
            return (
              <RankedChampionRow
                key={`${champ.lane}-${champ.id}`}
                champ={champ}
                displayRank={displayRank}
                isAllLanes={isAllLanes}
                laneInfo={laneMeta[champ.lane]}
                sortBy={sortBy}
                isFavorite={favoriteChampionIds.has(champ.id)}
                onToggleFavoriteChampion={onToggleFavoriteChampion}
                onSelectChampion={onSelectChampion}
              />
            );
          })}
        </div>
      </div>
    ));
  };

  const renderFlatRows = () => (
    <div className="tierlist-tier-rows" data-testid="ranked-flat-sorted-list">
      {sortedChampions.map((champ, index) => (
        <RankedChampionRow
          key={`${champ.lane}-${champ.id}`}
          champ={champ}
          displayRank={index + 1}
          isAllLanes={isAllLanes}
          laneInfo={laneMeta[champ.lane]}
          sortBy={sortBy}
          isFavorite={favoriteChampionIds.has(champ.id)}
          onToggleFavoriteChampion={onToggleFavoriteChampion}
          onSelectChampion={onSelectChampion}
        />
      ))}
    </div>
  );

  const isEmpty = sortBy === "default" ? tierGroups.length === 0 : sortedChampions.length === 0;

  return (
    <div className="card tierlist-list-card">
      {tierLoading && !tierData ? (
        <div className="loading-skeleton-shell" data-testid="ranked-tierlist-loading">
          <div className="loading-banner">
            <div className="spinner" />
            <span>{t("ranked.loadingTierList")}</span>
            <LoadingDots size="sm" testId="ranked-tierlist-loading-dots" />
          </div>
          <ListSkeleton rows={7} variant="ranked" testId="ranked-tierlist-skeleton" />
        </div>
      ) : tierError && !tierData ? (
        <div className="tierlist-state-box">
          <span className="tierlist-error-text">{tierError}</span>
          <button type="button" className="tierlist-retry-btn" onClick={onRetryTierList}>
            {t("common.retry")}
          </button>
        </div>
      ) : isEmpty ? (
        <div className="tierlist-state-box">
          <span>
            {favoritesOnly && favoriteChampionIds.size === 0
              ? t("favorites.emptyList")
              : favoritesOnly
              ? t("favorites.emptyFiltered")
              : search.trim()
              ? t("ranked.noChampFoundSearch", { query: search })
              : tierFilter !== "all"
              ? t("ranked.noChampFoundTier")
              : t("ranked.noDataAvailable")}
          </span>
        </div>
      ) : (
        <div className="tierlist-list-scroll" data-testid="ranked-tierlist-scroll">
          {isAllLanes ? (
            sortBy === "default" ? (
              <div className="tierlist-tier-groups" data-testid="ranked-all-lanes-list">
                {renderTierGroups(tierGroups, "all")}
              </div>
            ) : (
              renderFlatRows()
            )
          ) : (
            activeLaneMeta && (
              <section
                className="ranked-lane-section"
                data-testid={`ranked-lane-section-${laneFilter}`}
              >
                <header className="ranked-lane-section-header">
                  <div className="ranked-lane-section-title-wrap">
                    {buildIconImg(activeLaneMeta.iconUrl, "ranked-lane-section-icon")}
                    <h3 className="ranked-lane-section-title">{activeLaneMeta.label}</h3>
                  </div>
                </header>

                {sortBy === "default" ? (
                  <div className="tierlist-tier-groups">
                    {renderTierGroups(tierGroups, laneFilter)}
                  </div>
                ) : (
                  renderFlatRows()
                )}
              </section>
            )
          )}
        </div>
      )}
    </div>
  );
});
