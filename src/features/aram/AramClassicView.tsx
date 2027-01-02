import { memo, useCallback, useDeferredValue, useMemo } from "react";
import { useTranslation } from "../../i18n";
import { useHoverBuildPrewarm } from "../../hooks/useHoverBuildPrewarm";
import { AramChampionRank, AramMode } from "../../types";
import { FilterDropdown } from "../../components/ui/FilterDropdown";
import { FavoritesFilterPill } from "../../components/ui/FavoriteControls";
import { getChampionTierFilterOptions, getTierListSortOptions } from "../../components/ui/filterOptions";
import { LoadingBar } from "../../components/ui/LoadingIndicators";
import { SearchInput } from "../../components/ui/SearchInput";
import { AramSortBy } from "./aramHelpers";
import { AramClassicListBody } from "./AramClassicList";

const EMPTY_FAVORITES: ReadonlySet<number> = new Set();

interface AramClassicViewProps {
  currentChampions: AramChampionRank[];
  filteredAramChampions: AramChampionRank[];
  isLoadingList: boolean;
  listError: string | null;
  aramSearch: string;
  onSearchChange: (val: string) => void;
  onSearchSubmit?: () => void;
  tierFilter?: string;
  onSelectTierFilter?: (val: string) => void;
  sortBy?: AramSortBy;
  onSelectSortBy?: (val: AramSortBy) => void;
  favoritesOnly?: boolean;
  favoriteChampionIds?: ReadonlySet<number>;
  onToggleFavoritesOnly?: () => void;
  onToggleFavoriteChampion?: (championId: number) => void;
  onSelectChampion?: (champ: AramChampionRank) => void;
  onRetryTierList: (mode: AramMode) => void;
  motionClassName?: string;
}

export const AramClassicView = memo(function AramClassicView({
  currentChampions,
  filteredAramChampions,
  isLoadingList,
  listError,
  aramSearch,
  onSearchChange,
  onSearchSubmit,
  tierFilter = "all",
  onSelectTierFilter,
  sortBy = "default",
  onSelectSortBy,
  favoritesOnly = false,
  favoriteChampionIds = EMPTY_FAVORITES,
  onToggleFavoritesOnly,
  onToggleFavoriteChampion,
  onSelectChampion,
  onRetryTierList,
  motionClassName,
}: AramClassicViewProps) {
  const { t } = useTranslation();
  const deferredSearch = useDeferredValue(aramSearch);
  const { schedulePrewarm, cancelPrewarm, handleScroll } = useHoverBuildPrewarm();

  const handleHoverChampion = useCallback(
    (champ: AramChampionRank) => {
      schedulePrewarm({
        championId: champ.id,
        queueId: 450,
        position: null,
        tier: null,
        region: "global",
        patch: null,
      });
    },
    [schedulePrewarm]
  );

  const championTierFilterOptions = useMemo(
    () => getChampionTierFilterOptions(t, "aram.allTiers"),
    [t]
  );
  const sortOptions = useMemo(() => getTierListSortOptions("aram", t), [t]);
  const hasChampions = currentChampions.length > 0;
  const controlsDisabled = isLoadingList && !hasChampions;

  const handleSelectTierFilter = useCallback(
    (val: string) => onSelectTierFilter?.(val),
    [onSelectTierFilter]
  );
  const handleSelectSortBy = useCallback(
    (val: string) => onSelectSortBy?.(val as AramSortBy),
    [onSelectSortBy]
  );
  const handleRetry = useCallback(() => {
    onRetryTierList("aram");
  }, [onRetryTierList]);

  return (
    <div
      className={`tierlist-layout${motionClassName ? ` ${motionClassName}` : ""}`}
      data-testid="aram-classic-view"
    >
      <div className="card tierlist-toolbar-card" data-testid="aram-classic-filters-card">
        <LoadingBar
          active={isLoadingList && currentChampions.length > 0}
          testId="aram-classic-loading-bar"
        />

        <div className="tierlist-toolbar-top">
          <div className="tierlist-hero-left">
            <h2 className="page-hero-title">{t("aram.classicRankingTitle")}</h2>
          </div>

          <div className="tierlist-hero-right">
            <div className="tierlist-hero-badges">
              <span className="tierlist-mode-badge is-aram-classic">{t("aram.aramTitle")}</span>
            </div>

            <SearchInput
              value={aramSearch}
              onChange={onSearchChange}
              onSubmit={onSearchSubmit}
              placeholder={t("common.searchChampionPlaceholder")}
              ariaLabel={t("aram.searchAramAria")}
              clearAriaLabel={t("aram.clearSearchAramAria")}
            />
          </div>
        </div>

        <div className="champ-filters-bar" data-testid="aram-classic-filters-bar">
          <div className="filter-group">
            <label id="aram-filter-champ-tier-label" htmlFor="aram-filter-champ-tier" className="filter-label">
              {t("filters.tierLabel")}
            </label>
            <FilterDropdown
              id="aram-filter-champ-tier"
              labelId="aram-filter-champ-tier-label"
              testId="aram-filter-champ-tier"
              value={tierFilter}
              options={championTierFilterOptions}
              disabled={controlsDisabled}
              onChange={handleSelectTierFilter}
            />
          </div>

          <div className="filter-group">
            <label id="aram-filter-sort-label" htmlFor="aram-filter-sort" className="filter-label">
              {t("ranked.sortLabel")}
            </label>
            <FilterDropdown
              id="aram-filter-sort"
              labelId="aram-filter-sort-label"
              testId="aram-filter-sort"
              value={sortBy}
              options={sortOptions}
              disabled={controlsDisabled}
              onChange={handleSelectSortBy}
            />
          </div>

          {onToggleFavoritesOnly && (
            <FavoritesFilterPill
              active={favoritesOnly}
              count={favoriteChampionIds.size}
              disabled={controlsDisabled}
              onToggle={onToggleFavoritesOnly}
              testId="aram-classic-favorites-filter"
            />
          )}
        </div>
      </div>

      <AramClassicListBody
        hasChampions={hasChampions}
        filteredAramChampions={filteredAramChampions}
        isLoadingList={isLoadingList}
        listError={listError}
        deferredSearch={deferredSearch}
        tierFilter={tierFilter}
        sortBy={sortBy}
        favoritesOnly={favoritesOnly}
        favoriteChampionIds={favoriteChampionIds}
        onToggleFavoriteChampion={onToggleFavoriteChampion}
        onSelectChampion={onSelectChampion}
        onHoverChampion={handleHoverChampion}
        onLeaveChampion={cancelPrewarm}
        onListScroll={handleScroll}
        onRetry={handleRetry}
      />
    </div>
  );
});
