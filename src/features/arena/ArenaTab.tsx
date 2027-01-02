import { memo, startTransition, useCallback, useDeferredValue, useEffect, useMemo, useState } from "react";
import "../../styles/TierListShared.css";
import "../../styles/TierListPillsStates.css";
import "../champ-select/ChampSelect.css";
import "./ArenaTab.css";
import { useTranslation } from "../../i18n";
import { useSubviewTransition } from "../../hooks/useSubviewTransition";
import type {
  ArenaChampionEntry,
  ArenaTierListResponse,
  ChampionBuild,
} from "../../types";
import { getChampionTierLabel } from "../../components/ui/championTier";
import { ArenaFilters, normalizeArenaTierFilter } from "./arenaStorage";
import {
  ArenaSortBy,
  ArenaTierGroup,
  filterArenaChampions,
  groupArenaByTier,
  sortArenaChampions,
} from "./arenaHelpers";
import { ArenaToolbarCard } from "./ArenaToolbarCard";
import { ArenaTierListCard } from "./ArenaTierListCard";
import { ArenaChampionDetail } from "./ArenaChampionDetail";

export * from "./arenaHelpers";

const EMPTY_TIER_GROUPS: ArenaTierGroup[] = [];
const EMPTY_CHAMPIONS: ArenaChampionEntry[] = [];
const EMPTY_FAVORITES: ReadonlySet<number> = new Set();

interface ArenaTabProps {
  isActive: boolean;
  filters: ArenaFilters;
  tierData: ArenaTierListResponse | null;
  tierLoading: boolean;
  tierError: string | null;
  selectedChampion: ArenaChampionEntry | null;
  championBuild: ChampionBuild | null;
  buildLoading: boolean;
  buildError: string | null;
  selectedBuildIndex: number;
  onPatchChange: (patch: string) => void;
  onDetailFilterChange: (
    filterType: "position" | "tier" | "region" | "patch",
    value: string
  ) => void;
  onSelectChampion: (entry: ArenaChampionEntry) => void;
  onSelectSynergyChampion: (championId: number) => void;
  onBackToTierList: () => void;
  onRetryTierList: () => void;
  onRetryBuild: () => void;
  onSelectBuild: (index: number) => void;
  savedChampionTierFilter?: string;
  onChampionTierFilterChange?: (tier: string) => void;
  favoriteChampionIds?: ReadonlySet<number>;
  onToggleFavoriteChampion?: (championId: number) => void;
}

/**
 * Top-level Arena (`CHERRY`) tab switching between the tier-grouped ranking list and champion detail.
 */
export const ArenaTab = memo(function ArenaTab({
  isActive,
  filters,
  tierData,
  tierLoading,
  tierError,
  selectedChampion,
  championBuild,
  buildLoading,
  buildError,
  selectedBuildIndex,
  onPatchChange,
  onDetailFilterChange,
  onSelectChampion,
  onSelectSynergyChampion,
  onBackToTierList,
  onRetryTierList,
  onRetryBuild,
  onSelectBuild,
  savedChampionTierFilter,
  onChampionTierFilterChange,
  favoriteChampionIds = EMPTY_FAVORITES,
  onToggleFavoriteChampion,
}: ArenaTabProps) {
  const { t } = useTranslation();
  const [search, setSearch] = useState("");
  const [tierFilter, setTierFilter] = useState<string>(() =>
    normalizeArenaTierFilter(savedChampionTierFilter)
  );
  const [sortBy, setSortBy] = useState<ArenaSortBy>("default");
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const deferredSearch = useDeferredValue(search);

  useEffect(() => {
    if (savedChampionTierFilter !== undefined) {
      setTierFilter(normalizeArenaTierFilter(savedChampionTierFilter));
    }
  }, [savedChampionTierFilter]);

  const handleSelectTierFilter = useCallback(
    (next: string) => {
      const normalized = normalizeArenaTierFilter(next);
      startTransition(() => {
        setTierFilter(normalized);
        onChampionTierFilterChange?.(normalized);
      });
    },
    [onChampionTierFilterChange]
  );

  const handleSelectSortBy = useCallback((next: ArenaSortBy) => {
    startTransition(() => setSortBy(next));
  }, []);

  const handleToggleFavoritesOnly = useCallback(() => {
    startTransition(() => setFavoritesOnly((prev) => !prev));
  }, []);

  const activeFavorites = favoritesOnly ? favoriteChampionIds : null;

  const filteredChampions = useMemo(
    () => filterArenaChampions(tierData?.champions ?? EMPTY_CHAMPIONS, tierFilter, deferredSearch, activeFavorites),
    [tierData?.champions, tierFilter, deferredSearch, activeFavorites]
  );

  const tierGroups = useMemo(
    () => (sortBy === "default" ? groupArenaByTier(filteredChampions) : EMPTY_TIER_GROUPS),
    [filteredChampions, sortBy]
  );

  const sortedChampions = useMemo(
    () => (sortBy === "default" ? EMPTY_CHAMPIONS : sortArenaChampions(filteredChampions, sortBy)),
    [filteredChampions, sortBy]
  );

  const handleSearchSubmit = useCallback(() => {
    let first: ArenaChampionEntry | undefined;
    if (search === deferredSearch) {
      first = sortBy === "default" ? tierGroups[0]?.items[0] : sortedChampions[0];
    } else {
      const immediate = filterArenaChampions(tierData?.champions ?? EMPTY_CHAMPIONS, tierFilter, search, activeFavorites);
      first =
        sortBy === "default"
          ? groupArenaByTier(immediate)[0]?.items[0]
          : sortArenaChampions(immediate, sortBy)[0];
    }
    if (first) onSelectChampion(first);
  }, [search, deferredSearch, sortBy, tierGroups, sortedChampions, tierData?.champions, tierFilter, activeFavorites, onSelectChampion]);

  const detailStatusTag =
    selectedChampion && selectedChampion.rank > 0
      ? t("arenaTab.detailStatus", {
          tier: getChampionTierLabel(selectedChampion.tier),
          rank: selectedChampion.rank,
        })
      : t("arenaTab.detailStatusFallback");

  const subviewMotionClass = useSubviewTransition(
    selectedChampion ? `detail:${selectedChampion.id}` : "list",
    selectedChampion ? 1 : 0,
    isActive,
    "depth"
  );

  return (
    <div
      className={`tab-content ${isActive ? "active-tab" : "inactive-tab"}`}
      data-tab="arena"
      data-testid="view-arena"
      aria-hidden={!isActive}
    >
      {selectedChampion ? (
        <ArenaChampionDetail
          selectedChampion={selectedChampion}
          championBuild={championBuild}
          buildLoading={buildLoading}
          buildError={buildError}
          detailStatusTag={detailStatusTag}
          selectedBuildIndex={selectedBuildIndex}
          onDetailFilterChange={onDetailFilterChange}
          onBackToTierList={onBackToTierList}
          onRetryBuild={onRetryBuild}
          onSelectBuild={onSelectBuild}
          onSelectSynergyChampion={onSelectSynergyChampion}
          isFavorite={favoriteChampionIds.has(selectedChampion.id)}
          onToggleFavorite={onToggleFavoriteChampion ? () => onToggleFavoriteChampion(selectedChampion.id) : undefined}
          motionClassName={subviewMotionClass}
        />
      ) : (
        <div
          className={`tierlist-layout${subviewMotionClass ? ` ${subviewMotionClass}` : ""}`}
          data-testid="arena-tierlist-view"
        >
          <ArenaToolbarCard
            filters={filters}
            tierData={tierData}
            tierLoading={tierLoading}
            search={search}
            onSearchChange={setSearch}
            onSearchSubmit={handleSearchSubmit}
            tierFilter={tierFilter}
            onSelectTierFilter={handleSelectTierFilter}
            sortBy={sortBy}
            onSelectSortBy={handleSelectSortBy}
            favoritesOnly={favoritesOnly}
            favoritesCount={favoriteChampionIds.size}
            onToggleFavoritesOnly={handleToggleFavoritesOnly}
            onPatchChange={onPatchChange}
          />

          <ArenaTierListCard
            tierLoading={tierLoading}
            tierData={tierData}
            tierError={tierError}
            tierGroups={tierGroups}
            sortBy={sortBy}
            sortedChampions={sortedChampions}
            search={deferredSearch}
            tierFilter={tierFilter}
            favoritesOnly={favoritesOnly}
            favoriteChampionIds={favoriteChampionIds}
            onToggleFavoriteChampion={onToggleFavoriteChampion}
            patch={filters.patch}
            onSelectChampion={onSelectChampion}
            onRetryTierList={onRetryTierList}
          />
        </div>
      )}
    </div>
  );
});
