import { memo, useMemo } from "react";
import { useTranslation } from "../../i18n";
import { AramChampionRank, AramMode } from "../../types";
import { resolveCachedAssetUrl } from "../../utils/assets";
import { FilterDropdown } from "../../components/ui/FilterDropdown";
import { FavoritesFilterPill, FavoriteStarButton } from "../../components/ui/FavoriteControls";
import { getChampionTierFilterOptions, getTierListSortOptions } from "../../components/ui/filterOptions";
import { ListSkeleton, LoadingBar, LoadingDots } from "../../components/ui/LoadingIndicators";
import { SearchInput } from "../../components/ui/SearchInput";
import { AramSortBy, getChampionTierClass, getChampionTierLabel } from "./aramHelpers";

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

  const championTierFilterOptions = useMemo(
    () => getChampionTierFilterOptions(t, "aram.allTiers"),
    [t]
  );
  const sortOptions = useMemo(() => getTierListSortOptions("aram", t), [t]);
  const controlsDisabled = isLoadingList && currentChampions.length === 0;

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
              onChange={(val) => onSelectTierFilter?.(val)}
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
              onChange={(val) => onSelectSortBy?.(val as AramSortBy)}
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

      <div className="card tierlist-list-card aram-classic-list-card">
        {isLoadingList && currentChampions.length === 0 ? (
          <div className="loading-skeleton-shell" data-testid="aram-classic-loading">
            <div className="loading-banner">
              <div className="spinner" />
              <span>{t("aram.loadingRanking")}</span>
              <LoadingDots size="sm" testId="aram-classic-loading-dots" />
            </div>
            <ListSkeleton rows={7} variant="aram" testId="aram-classic-skeleton" />
          </div>
        ) : listError && currentChampions.length === 0 ? (
          <div className="tierlist-state-box">
            <span className="tierlist-error-text">{listError}</span>
            <button
              type="button"
              className="tierlist-retry-btn"
              onClick={() => onRetryTierList("aram")}
            >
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
                : aramSearch.trim()
                ? t("aram.noChampFoundSearch", { query: aramSearch })
                : tierFilter !== "all"
                ? t("aram.noChampFoundTier")
                : t("aram.noChampFound")}
            </span>
          </div>
        ) : (
          <div className="tierlist-list-scroll aram-classic-list" data-testid="aram-classic-list">
            {filteredAramChampions.map((champ, index) => (
              <div key={champ.id} className="tierlist-champ-row">
                <button
                  type="button"
                  className="tierlist-champ-row-main"
                  onClick={() => onSelectChampion?.(champ)}
                  data-testid={`aram-classic-champ-${champ.key}`}
                >
                  <span className="tierlist-rank-num">
                    #{sortBy === "default" ? champ.rank : index + 1}
                  </span>
                  <div className="dd-icon-frame tierlist-champ-frame">
                    <img src={resolveCachedAssetUrl(champ.icon_url)} alt={champ.name} className="tierlist-champ-avatar" loading="lazy" decoding="async" />
                  </div>
                  <span className="tierlist-champ-name">{champ.name}</span>

                  <div className="tierlist-row-stats">
                    {champ.win_rate !== null && champ.win_rate !== undefined && (
                      <span className={`stat-pill ${sortBy === "win_rate" ? "is-sort-active" : ""}`}>
                        <span className="stat-pill-label">WR</span>
                        <span className={`stat-pill-val ${champ.win_rate >= 52 ? "is-high" : champ.win_rate < 48 ? "is-low" : ""}`}>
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
                {onToggleFavoriteChampion && (
                  <FavoriteStarButton
                    championName={champ.name}
                    isFavorite={favoriteChampionIds.has(champ.id)}
                    onToggle={() => onToggleFavoriteChampion(champ.id)}
                    testId={`aram-classic-fav-${champ.key}`}
                  />
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
});
