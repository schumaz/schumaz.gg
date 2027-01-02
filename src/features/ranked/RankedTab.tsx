import { memo, startTransition, useCallback, useDeferredValue, useEffect, useMemo, useState } from "react";
import "../../styles/TierListShared.css";
import "../../styles/TierListPillsStates.css";
import "../champ-select/ChampSelect.css";
import "./RankedTab.css";
import { useTranslation } from "../../i18n";
import { useSubviewTransition } from "../../hooks/useSubviewTransition";
import { ChampionBuild, FlashKeyPreference, RankedChampionEntry, RankedTierListResponse, SpellMetadata } from "../../types";
import { getChampionTierLabel } from "../../components/ui/championTier";
import { RankedFilters } from "./rankedStorage";
import { filterRankedChampions, getLaneMeta, groupByTier, RankedSortBy, sortRankedChampions, TierGroup } from "./rankedHelpers";
import { RankedToolbarCard } from "./RankedToolbarCard";
import { RankedTierListCard } from "./RankedTierListCard";
import { RankedChampionDetail } from "./RankedChampionDetail";

export * from "./rankedHelpers";

const EMPTY_TIER_GROUPS: TierGroup[] = [];
const EMPTY_CHAMPIONS: RankedChampionEntry[] = [];
const EMPTY_FAVORITES: ReadonlySet<number> = new Set();

interface RankedTabProps {
  isActive: boolean;
  filters: RankedFilters;
  tierData: RankedTierListResponse | null;
  tierLoading: boolean;
  tierError: string | null;
  selectedChampion: RankedChampionEntry | null;
  championBuild: ChampionBuild | null;
  buildLoading: boolean;
  buildError: string | null;
  orderedSpells: SpellMetadata[];
  flashKey?: FlashKeyPreference;
  selectedSpellPairIndex?: number;
  selectedRunePageIndex: number;
  selectedBuildIndex: number;
  onTierListFilterChange: (filterType: "position" | "tier" | "region" | "patch", value: string) => void;
  onDetailFilterChange: (filterType: "position" | "tier" | "region" | "patch", value: string) => void;
  onSelectChampion: (entry: RankedChampionEntry) => void;
  onBackToTierList: () => void;
  onRetryTierList: () => void;
  onRetryBuild: () => void;
  onSelectSpellPair?: (pairIndex: number) => void;
  onSelectRunePage: (pageIndex: number) => void;
  onSelectBuild: (index: number) => void;
  onSelectMatchupChampion?: (championId: number) => void;
  savedChampionTierFilter?: string;
  onChampionTierFilterChange?: (tier: string) => void;
  favoriteChampionIds?: ReadonlySet<number>;
  onToggleFavoriteChampion?: (championId: number) => void;
}

export const RankedTab = memo(function RankedTab({
  isActive,
  filters,
  tierData,
  tierLoading,
  tierError,
  selectedChampion,
  championBuild,
  buildLoading,
  buildError,
  orderedSpells,
  flashKey,
  selectedSpellPairIndex = 0,
  selectedRunePageIndex,
  selectedBuildIndex,
  onTierListFilterChange,
  onDetailFilterChange,
  onSelectChampion,
  onBackToTierList,
  onRetryTierList,
  onRetryBuild,
  onSelectSpellPair,
  onSelectRunePage,
  onSelectBuild,
  onSelectMatchupChampion,
  savedChampionTierFilter,
  onChampionTierFilterChange,
  favoriteChampionIds = EMPTY_FAVORITES,
  onToggleFavoriteChampion,
}: RankedTabProps) {
  const { t } = useTranslation();
  const [search, setSearch] = useState("");
  const [tierFilter, setTierFilter] = useState<string>(savedChampionTierFilter || "all");
  const [sortBy, setSortBy] = useState<RankedSortBy>("default");
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const deferredSearch = useDeferredValue(search);

  useEffect(() => {
    if (savedChampionTierFilter) {
      setTierFilter(savedChampionTierFilter);
    }
  }, [savedChampionTierFilter]);

  const handleSelectTierFilter = useCallback(
    (next: string) => {
      startTransition(() => {
        setTierFilter(next);
        onChampionTierFilterChange?.(next);
      });
    },
    [onChampionTierFilterChange]
  );

  const handleSelectSortBy = useCallback((next: RankedSortBy) => {
    startTransition(() => setSortBy(next));
  }, []);

  const handleToggleFavoritesOnly = useCallback(() => {
    startTransition(() => setFavoritesOnly((prev) => !prev));
  }, []);

  const laneMeta = useMemo(() => getLaneMeta(t), [t]);
  const isAllLanes = filters.lane === "all";
  const sortMode = isAllLanes ? "all" : "lane";
  const activeFavorites = favoritesOnly ? favoriteChampionIds : null;

  const filteredChampions = useMemo(
    () => filterRankedChampions(tierData?.champions ?? EMPTY_CHAMPIONS, filters.lane, tierFilter, deferredSearch, activeFavorites),
    [tierData?.champions, filters.lane, tierFilter, deferredSearch, activeFavorites]
  );

  const tierGroups = useMemo(
    () => (sortBy === "default" ? groupByTier(filteredChampions, sortMode) : EMPTY_TIER_GROUPS),
    [filteredChampions, sortBy, sortMode]
  );

  const sortedChampions = useMemo(
    () => (sortBy === "default" ? EMPTY_CHAMPIONS : sortRankedChampions(filteredChampions, sortBy, sortMode)),
    [filteredChampions, sortBy, sortMode]
  );

  const handleSearchSubmit = useCallback(() => {
    let first: RankedChampionEntry | undefined;
    if (search === deferredSearch) {
      first = sortBy === "default" ? tierGroups[0]?.items[0] : sortedChampions[0];
    } else {
      const immediate = filterRankedChampions(tierData?.champions ?? EMPTY_CHAMPIONS, filters.lane, tierFilter, search, activeFavorites);
      first = sortBy === "default" ? groupByTier(immediate, sortMode)[0]?.items[0] : sortRankedChampions(immediate, sortBy, sortMode)[0];
    }
    if (first) onSelectChampion(first);
  }, [search, deferredSearch, sortBy, tierGroups, sortedChampions, tierData?.champions, filters.lane, tierFilter, activeFavorites, sortMode, onSelectChampion]);

  const activeLaneMeta = filters.lane !== "all" ? laneMeta[filters.lane] : null;

  const detailStatusTag = selectedChampion
    ? isAllLanes && (selectedChampion.overall_rank ?? 0) > 0
      ? t("ranked.detailStatusGeneral", {
          tier: getChampionTierLabel(selectedChampion.tier),
          rank: selectedChampion.overall_rank ?? 0,
        })
      : selectedChampion.rank > 0
        ? t("ranked.detailStatusLane", {
            tier: getChampionTierLabel(selectedChampion.tier),
            rank: selectedChampion.rank,
            lane: laneMeta[selectedChampion.lane].shortLabel,
          })
        : t("ranked.detailStatusFallback")
    : t("ranked.detailStatusFallback");

  const subviewMotionClass = useSubviewTransition(
    selectedChampion ? `detail:${selectedChampion.id}` : "list",
    selectedChampion ? 1 : 0,
    isActive,
    "depth"
  );

  return (
    <div
      className={`tab-content ${isActive ? "active-tab" : "inactive-tab"}`}
      data-tab="ranked"
      data-testid="view-ranked"
      aria-hidden={!isActive}
    >
      {selectedChampion ? (
        <RankedChampionDetail
          selectedChampion={selectedChampion}
          championBuild={championBuild}
          buildLoading={buildLoading}
          buildError={buildError}
          detailStatusTag={detailStatusTag}
          orderedSpells={orderedSpells}
          flashKey={flashKey}
          selectedSpellPairIndex={selectedSpellPairIndex}
          selectedRunePageIndex={selectedRunePageIndex}
          selectedBuildIndex={selectedBuildIndex}
          onDetailFilterChange={onDetailFilterChange}
          onBackToTierList={onBackToTierList}
          onRetryBuild={onRetryBuild}
          onSelectSpellPair={onSelectSpellPair}
          onSelectRunePage={onSelectRunePage}
          onSelectBuild={onSelectBuild}
          onSelectMatchupChampion={onSelectMatchupChampion}
          isFavorite={favoriteChampionIds.has(selectedChampion.id)}
          onToggleFavorite={onToggleFavoriteChampion ? () => onToggleFavoriteChampion(selectedChampion.id) : undefined}
          motionClassName={subviewMotionClass}
        />
      ) : (
        <div
          className={`tierlist-layout${subviewMotionClass ? ` ${subviewMotionClass}` : ""}`}
          data-testid="ranked-tierlist-view"
        >
          <RankedToolbarCard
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
            laneMeta={laneMeta}
            onTierListFilterChange={onTierListFilterChange}
          />

          <RankedTierListCard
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
            laneFilter={filters.lane}
            isAllLanes={isAllLanes}
            activeLaneMeta={activeLaneMeta}
            laneMeta={laneMeta}
            eloTier={filters.tier}
            region={filters.region}
            patch={filters.patch}
            onSelectChampion={onSelectChampion}
            onRetryTierList={onRetryTierList}
          />
        </div>
      )}
    </div>
  );
});
