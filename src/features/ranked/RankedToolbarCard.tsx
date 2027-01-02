import { memo, useMemo } from "react";
import { useTranslation } from "../../i18n";
import { RankedLane, RankedTierListResponse } from "../../types";
import { FilterDropdown } from "../../components/ui/FilterDropdown";
import { FavoritesFilterPill } from "../../components/ui/FavoriteControls";
import { buildIconImg, getChampionTierFilterOptions, getRegionOptions, getTierListSortOptions, getTierOptions } from "../../components/ui/filterOptions";
import { LoadingBar } from "../../components/ui/LoadingIndicators";
import { PatchProtectionIndicator } from "../../components/ui/PatchProtectionIndicator";
import { computePatchUiMeta } from "../../components/ui/patchUiMeta";
import { SearchInput } from "../../components/ui/SearchInput";
import { RankedFilters } from "./rankedStorage";
import { LANE_ORDER, LaneMetaItem, RankedSortBy } from "./rankedHelpers";

interface RankedToolbarCardProps {
  filters: RankedFilters;
  tierData: RankedTierListResponse | null;
  tierLoading: boolean;
  search: string;
  onSearchChange: (val: string) => void;
  onSearchSubmit?: () => void;
  tierFilter: string;
  onSelectTierFilter: (val: string) => void;
  sortBy?: RankedSortBy;
  onSelectSortBy?: (val: RankedSortBy) => void;
  favoritesOnly?: boolean;
  favoritesCount?: number;
  onToggleFavoritesOnly?: () => void;
  laneMeta: Record<RankedLane, LaneMetaItem>;
  onTierListFilterChange: (
    filterType: "position" | "tier" | "region" | "patch",
    value: string
  ) => void;
}

export const RankedToolbarCard = memo(function RankedToolbarCard({
  filters,
  tierData,
  tierLoading,
  search,
  onSearchChange,
  onSearchSubmit,
  tierFilter,
  onSelectTierFilter,
  sortBy = "default",
  onSelectSortBy,
  favoritesOnly = false,
  favoritesCount = 0,
  onToggleFavoritesOnly,
  laneMeta,
  onTierListFilterChange,
}: RankedToolbarCardProps) {
  const { t } = useTranslation();

  const tierOptions = useMemo(() => getTierOptions(t), [t]);
  const regionOptions = useMemo(() => getRegionOptions(t), [t]);
  const championTierFilterOptions = useMemo(() => getChampionTierFilterOptions(t), [t]);
  const sortOptions = useMemo(() => getTierListSortOptions("ranked", t), [t]);

  const {
    patchOptions, patchDropdownOptions, isPatchProtectionActive, remainingHoursShort, protectionTooltipText,
  } = useMemo(
    () =>
      computePatchUiMeta({
        activePatch: tierData?.active_patch ?? filters.patch,
        availablePatches: tierData?.available_patches,
        patchFallbackApplied: tierData?.patch_fallback_applied,
        remainingHours: tierData?.patch_protection_remaining_hours,
        t,
      }),
    [tierData?.active_patch, filters.patch, tierData?.available_patches, tierData?.patch_fallback_applied, tierData?.patch_protection_remaining_hours, t]
  );

  const activePatchValue = tierData?.active_patch || filters.patch || patchOptions[0] || "";

  return (
    <section className="card tierlist-toolbar-card" data-testid="ranked-filters-card">
      <LoadingBar active={Boolean(tierLoading && tierData)} testId="ranked-loading-bar" />

      <div className="tierlist-toolbar-top">
        <div className="tierlist-hero-left">
          <h2 className="page-hero-title">{t("ranked.title")}</h2>
        </div>

        <div className="tierlist-hero-right">
          <div className="tierlist-hero-badges">
            {isPatchProtectionActive && (
              <span
                className="badge badge-warning badge-stat patch-fallback-badge"
                title={protectionTooltipText}
                data-testid="ranked-patch-fallback-badge"
              >
                🛡️ {t("filters.protectedVolume", { patch: activePatchValue })}
                {remainingHoursShort ? ` · ${remainingHoursShort}` : ""}
              </span>
            )}
            <span className="tierlist-mode-badge">{t("ranked.modeBadge")}</span>
          </div>

          <SearchInput
            value={search}
            onChange={onSearchChange}
            onSubmit={onSearchSubmit}
            placeholder={t("common.searchChampionPlaceholder")}
            ariaLabel={t("ranked.searchAria")}
            clearAriaLabel={t("ranked.clearSearchAria")}
            testId="ranked-toolbar-search-wrap"
          />
        </div>
      </div>

      <div className="champ-filters-bar" data-testid="ranked-filters-bar">
        <div className="filter-group">
          <label id="ranked-filter-tier-label" htmlFor="ranked-filter-tier" className="filter-label">
            {t("filters.eloLabel")}
          </label>
          <FilterDropdown
            id="ranked-filter-tier"
            labelId="ranked-filter-tier-label"
            testId="ranked-filter-tier"
            value={filters.tier}
            options={tierOptions}
            disabled={tierLoading}
            onChange={(val) => onTierListFilterChange("tier", val)}
          />
        </div>

        <div className="filter-group">
          <label id="ranked-filter-region-label" htmlFor="ranked-filter-region" className="filter-label">
            {t("filters.regionLabel")}
          </label>
          <FilterDropdown
            id="ranked-filter-region"
            labelId="ranked-filter-region-label"
            testId="ranked-filter-region"
            value={filters.region}
            options={regionOptions}
            disabled={tierLoading}
            onChange={(val) => onTierListFilterChange("region", val)}
          />
        </div>

        <div className="filter-group filter-group-patch">
          <label id="ranked-filter-patch-label" htmlFor="ranked-filter-patch" className="filter-label">
            {t("filters.patchLabel")}
          </label>
          <FilterDropdown
            id="ranked-filter-patch"
            labelId="ranked-filter-patch-label"
            testId="ranked-filter-patch"
            value={activePatchValue}
            options={patchDropdownOptions}
            disabled={tierLoading}
            onChange={(val) => onTierListFilterChange("patch", val)}
          />

          {isPatchProtectionActive && (
            <PatchProtectionIndicator
              idPrefix="ranked-"
              remainingHoursShort={remainingHoursShort}
              tooltipText={protectionTooltipText}
            />
          )}
        </div>
      </div>

      <div className="ranked-lane-tabs-row">
        <div
          className="ranked-lane-tabs"
          role="group"
          aria-label={t("ranked.filterByLaneAria")}
          data-testid="ranked-lane-tabs"
        >
          <button
            type="button"
            className={`ranked-lane-pill ${filters.lane === "all" ? "active" : ""}`}
            aria-pressed={filters.lane === "all"}
            onClick={() => onTierListFilterChange("position", "all")}
            data-testid="ranked-lane-tab-all"
          >
            <span>{t("ranked.allLanes")}</span>
          </button>
          {LANE_ORDER.map((lane) => {
            const meta = laneMeta[lane];
            const isSelected = filters.lane === lane;
            return (
              <button
                key={lane}
                type="button"
                className={`ranked-lane-pill ${isSelected ? "active" : ""}`}
                aria-pressed={isSelected}
                onClick={() => onTierListFilterChange("position", lane)}
                data-testid={`ranked-lane-tab-${lane}`}
              >
                <span className="ranked-lane-icon-box" aria-hidden="true">
                  {buildIconImg(meta.iconUrl, `ranked-lane-pill-icon lane-${lane}`)}
                </span>
                <span>{meta.shortLabel}</span>
              </button>
            );
          })}
        </div>

        <span className="ranked-tabs-pipe" aria-hidden="true">|</span>

        <div className="filter-group ranked-tier-filter-group">
          <label id="ranked-filter-champ-tier-label" htmlFor="ranked-filter-champ-tier" className="filter-label">
            {t("filters.tierLabel")}
          </label>
          <FilterDropdown
            id="ranked-filter-champ-tier"
            labelId="ranked-filter-champ-tier-label"
            testId="ranked-filter-champ-tier"
            value={tierFilter}
            options={championTierFilterOptions}
            disabled={tierLoading && !tierData}
            onChange={onSelectTierFilter}
          />
        </div>

        <div className="filter-group ranked-tier-filter-group">
          <label id="ranked-filter-sort-label" htmlFor="ranked-filter-sort" className="filter-label">
            {t("ranked.sortLabel")}
          </label>
          <FilterDropdown
            id="ranked-filter-sort"
            labelId="ranked-filter-sort-label"
            testId="ranked-filter-sort"
            value={sortBy}
            options={sortOptions}
            disabled={tierLoading && !tierData}
            onChange={(val) => onSelectSortBy?.(val as RankedSortBy)}
          />
        </div>

        {onToggleFavoritesOnly && (
          <FavoritesFilterPill
            active={favoritesOnly}
            count={favoritesCount}
            disabled={tierLoading && !tierData}
            onToggle={onToggleFavoritesOnly}
            testId="ranked-favorites-filter"
          />
        )}
      </div>
    </section>
  );
});
