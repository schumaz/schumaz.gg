import { memo, useMemo } from "react";
import { useTranslation } from "../../i18n";
import type { ArenaTierListResponse } from "../../types";
import { FilterDropdown } from "../../components/ui/FilterDropdown";
import { FavoritesFilterPill } from "../../components/ui/FavoriteControls";
import {
  getChampionTierFilterOptions,
  getTierListSortOptions,
} from "../../components/ui/filterOptions";
import { LoadingBar } from "../../components/ui/LoadingIndicators";
import { PatchProtectionIndicator } from "../../components/ui/PatchProtectionIndicator";
import { computePatchUiMeta } from "../../components/ui/patchUiMeta";
import { SearchInput } from "../../components/ui/SearchInput";
import type { ArenaSortBy } from "./arenaHelpers";
import type { ArenaFilters } from "./arenaStorage";

interface ArenaToolbarCardProps {
  filters: ArenaFilters;
  tierData: ArenaTierListResponse | null;
  tierLoading: boolean;
  search: string;
  onSearchChange: (val: string) => void;
  onSearchSubmit?: () => void;
  tierFilter: string;
  onSelectTierFilter: (val: string) => void;
  sortBy?: ArenaSortBy;
  onSelectSortBy?: (val: ArenaSortBy) => void;
  favoritesOnly?: boolean;
  favoritesCount?: number;
  onToggleFavoritesOnly?: () => void;
  onPatchChange: (patch: string) => void;
}

/**
 * Top toolbar card for the Arena (`3x6`) tier list with search, champion tier filter, and patch controls.
 */
export const ArenaToolbarCard = memo(function ArenaToolbarCard({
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
  onPatchChange,
}: ArenaToolbarCardProps) {
  const { t } = useTranslation();

  const championTierFilterOptions = useMemo(
    () => getChampionTierFilterOptions(t, "arenaTab.allTiers"),
    [t]
  );
  const sortOptions = useMemo(() => getTierListSortOptions("arena", t), [t]);

  const {
    patchOptions,
    patchDropdownOptions,
    isPatchProtectionActive,
    remainingHoursShort,
    protectionTooltipText,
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
    <section className="card tierlist-toolbar-card" data-testid="arena-filters-card">
      <LoadingBar active={Boolean(tierLoading && tierData)} testId="arena-loading-bar" />

      <div className="tierlist-toolbar-top">
        <div className="tierlist-hero-left">
          <h2 className="page-hero-title">{t("arenaTab.title")}</h2>
        </div>

        <div className="tierlist-hero-right">
          <div className="tierlist-hero-badges">
            {isPatchProtectionActive && (
              <span
                className="badge badge-warning badge-stat patch-fallback-badge"
                title={protectionTooltipText}
                data-testid="arena-patch-fallback-badge"
              >
                🛡️ {t("filters.protectedVolume", { patch: activePatchValue })}
                {remainingHoursShort ? ` · ${remainingHoursShort}` : ""}
              </span>
            )}
            <span className="tierlist-mode-badge">{t("arenaTab.modeBadge")}</span>
          </div>

          <SearchInput
            value={search}
            onChange={onSearchChange}
            onSubmit={onSearchSubmit}
            placeholder={t("common.searchChampionPlaceholder")}
            ariaLabel={t("arenaTab.searchAria")}
            clearAriaLabel={t("arenaTab.clearSearchAria")}
            testId="arena-toolbar-search-wrap"
          />
        </div>
      </div>

      <div className="champ-filters-bar" data-testid="arena-filters-bar">
        <div className="filter-group">
          <label
            id="arena-filter-champ-tier-label"
            htmlFor="arena-filter-champ-tier"
            className="filter-label"
          >
            {t("filters.tierLabel")}
          </label>
          <FilterDropdown
            id="arena-filter-champ-tier"
            labelId="arena-filter-champ-tier-label"
            testId="arena-filter-champ-tier"
            value={tierFilter}
            options={championTierFilterOptions}
            disabled={tierLoading && !tierData}
            onChange={onSelectTierFilter}
          />
        </div>

        <div className="filter-group">
          <label
            id="arena-filter-sort-label"
            htmlFor="arena-filter-sort"
            className="filter-label"
          >
            {t("ranked.sortLabel")}
          </label>
          <FilterDropdown
            id="arena-filter-sort"
            labelId="arena-filter-sort-label"
            testId="arena-filter-sort"
            value={sortBy}
            options={sortOptions}
            disabled={tierLoading && !tierData}
            onChange={(val) => onSelectSortBy?.(val as ArenaSortBy)}
          />
        </div>

        <div className="filter-group filter-group-patch">
          <label id="arena-filter-patch-label" htmlFor="arena-filter-patch" className="filter-label">
            {t("filters.patchLabel")}
          </label>
          <FilterDropdown
            id="arena-filter-patch"
            labelId="arena-filter-patch-label"
            testId="arena-filter-patch"
            value={activePatchValue}
            options={patchDropdownOptions}
            disabled={tierLoading}
            onChange={onPatchChange}
          />

          {isPatchProtectionActive && (
            <PatchProtectionIndicator
              idPrefix="arena-"
              remainingHoursShort={remainingHoursShort}
              tooltipText={protectionTooltipText}
            />
          )}
        </div>

        {onToggleFavoritesOnly && (
          <FavoritesFilterPill
            active={favoritesOnly}
            count={favoritesCount}
            disabled={tierLoading && !tierData}
            onToggle={onToggleFavoritesOnly}
            testId="arena-favorites-filter"
          />
        )}
      </div>
    </section>
  );
});
