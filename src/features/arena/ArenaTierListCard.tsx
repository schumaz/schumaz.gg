import { memo, useCallback, useRef } from "react";
import { useTranslation } from "../../i18n";
import { useHoverBuildPrewarm } from "../../hooks/useHoverBuildPrewarm";
import type { ArenaChampionEntry, ArenaTierListResponse } from "../../types";
import { ListSkeleton, LoadingDots } from "../../components/ui/LoadingIndicators";
import { getChampionTierClass, getChampionTierLabel } from "../../components/ui/championTier";
import type { ArenaSortBy, ArenaTierGroup } from "./arenaHelpers";
import { ArenaChampionRow } from "./ArenaChampionRow";

const EMPTY_CHAMPIONS: ArenaChampionEntry[] = [];
const EMPTY_FAVORITES: ReadonlySet<number> = new Set();

interface ArenaTierListCardProps {
  tierLoading: boolean;
  tierData: ArenaTierListResponse | null;
  tierError: string | null;
  tierGroups: ArenaTierGroup[];
  sortBy?: ArenaSortBy;
  sortedChampions?: ArenaChampionEntry[];
  search: string;
  tierFilter: string;
  favoritesOnly?: boolean;
  favoriteChampionIds?: ReadonlySet<number>;
  onToggleFavoriteChampion?: (championId: number) => void;
  patch?: string | null;
  onSelectChampion: (entry: ArenaChampionEntry) => void;
  onRetryTierList: () => void;
}

/**
 * Scrollable tier-grouped Arena (`3x6`) champion list displaying Top 3 rate, 1st place rate, pick rate, and ban rate.
 */
export const ArenaTierListCard = memo(function ArenaTierListCard({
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
  patch = null,
  onSelectChampion,
  onRetryTierList,
}: ArenaTierListCardProps) {
  const { t } = useTranslation();
  const { schedulePrewarm, cancelPrewarm, handleScroll } = useHoverBuildPrewarm();
  const patchRef = useRef(patch);
  patchRef.current = patch;

  const handleHoverChampion = useCallback(
    (entry: ArenaChampionEntry) => {
      schedulePrewarm({
        championId: entry.id,
        queueId: 1700,
        position: null,
        tier: null,
        region: null,
        patch: patchRef.current,
      });
    },
    [schedulePrewarm]
  );

  let runningRank = 0;
  const isEmpty = sortBy === "default" ? tierGroups.length === 0 : sortedChampions.length === 0;

  return (
    <div className="card tierlist-list-card">
      {tierLoading && !tierData ? (
        <div className="loading-skeleton-shell" data-testid="arena-tierlist-loading">
          <div className="loading-banner">
            <div className="spinner" />
            <span>{t("arenaTab.loadingTierList")}</span>
            <LoadingDots size="sm" testId="arena-tierlist-loading-dots" />
          </div>
          <ListSkeleton rows={7} variant="ranked" testId="arena-tierlist-skeleton" />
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
              ? t("arenaTab.noChampFoundSearch", { query: search })
              : tierFilter !== "all"
              ? t("arenaTab.noChampFoundTier")
              : t("arenaTab.noDataAvailable")}
          </span>
        </div>
      ) : (
        <div className="tierlist-list-scroll arena-list-scroll" onScroll={handleScroll} data-testid="arena-tierlist-scroll">
          {sortBy === "default" ? (
            <div className="tierlist-tier-groups arena-tier-groups" data-testid="arena-tier-groups">
              {tierGroups.map((group) => (
                <div
                  key={`arena-tier-${group.tier}`}
                  className="tierlist-tier-group"
                  data-testid={`arena-tier-group-${group.tier}`}
                >
                  <div className="tierlist-tier-group-header">
                    <span className={`tier-pill ${getChampionTierClass(group.tier)}`}>
                      {getChampionTierLabel(group.tier)}
                    </span>
                    <span className="tierlist-tier-group-count">
                      {group.items.length}{" "}
                      {group.items.length === 1
                        ? t("common.championSingular")
                        : t("common.championPlural")}
                    </span>
                  </div>

                  <div className="tierlist-tier-rows">
                    {group.items.map((champ) => {
                      runningRank += 1;
                      const displayRank = champ.rank > 0 ? champ.rank : runningRank;
                      return (
                        <ArenaChampionRow
                          key={champ.id}
                          champ={champ}
                          displayRank={displayRank}
                          sortBy={sortBy}
                          isFavorite={favoriteChampionIds.has(champ.id)}
                          onToggleFavoriteChampion={onToggleFavoriteChampion}
                          onSelectChampion={onSelectChampion}
                          onHoverChampion={handleHoverChampion}
                          onLeaveChampion={cancelPrewarm}
                        />
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="tierlist-tier-rows" data-testid="arena-flat-sorted-list">
              {sortedChampions.map((champ, index) => (
                <ArenaChampionRow
                  key={champ.id}
                  champ={champ}
                  displayRank={index + 1}
                  sortBy={sortBy}
                  isFavorite={favoriteChampionIds.has(champ.id)}
                  onToggleFavoriteChampion={onToggleFavoriteChampion}
                  onSelectChampion={onSelectChampion}
                  onHoverChampion={handleHoverChampion}
                  onLeaveChampion={cancelPrewarm}
                />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
});
