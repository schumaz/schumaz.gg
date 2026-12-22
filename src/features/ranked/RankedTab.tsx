import { memo, startTransition, useCallback, useDeferredValue, useEffect, useMemo, useState } from "react";
import { useTranslation } from "../../i18n";
import { useSubviewTransition } from "../../hooks/useSubviewTransition";
import {
  ChampionBuild,
  FlashKeyPreference,
  RankedChampionEntry,
  RankedTierListResponse,
  SpellMetadata,
} from "../../types";
import { normalizeChampionSearch } from "../../utils/championSearch";
import { normalizeChampionTier } from "../../components/ui/championTier";
import { getChampionTierLabel } from "../aram/aramHelpers";
import { RankedFilters } from "./rankedStorage";
import {
  getLaneMeta,
  groupByTier,
} from "./rankedHelpers";
import { RankedToolbarCard } from "./RankedToolbarCard";
import { RankedTierListCard } from "./RankedTierListCard";
import { RankedChampionDetail } from "./RankedChampionDetail";

export * from "./rankedHelpers";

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
  onTierListFilterChange: (
    filterType: "position" | "tier" | "region" | "patch",
    value: string
  ) => void;
  onDetailFilterChange: (
    filterType: "position" | "tier" | "region" | "patch",
    value: string
  ) => void;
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
}: RankedTabProps) {
  const { t } = useTranslation();
  const [search, setSearch] = useState("");
  const [tierFilter, setTierFilter] = useState<string>(savedChampionTierFilter || "all");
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

  const laneMeta = useMemo(() => getLaneMeta(t), [t]);
  const isAllLanes = filters.lane === "all";

  const filteredChampions = useMemo(() => {
    const raw = tierData?.champions ?? [];
    const query = normalizeChampionSearch(deferredSearch);

    return raw.filter((c) => {
      if (filters.lane !== "all" && c.lane !== filters.lane) return false;
      if (tierFilter !== "all" && String(normalizeChampionTier(c.tier)) !== tierFilter) return false;
      if (query && !normalizeChampionSearch(c.name).includes(query)) return false;
      return true;
    });
  }, [tierData?.champions, filters.lane, tierFilter, deferredSearch]);

  const tierGroups = useMemo(() => {
    return groupByTier(filteredChampions, isAllLanes ? "all" : "lane");
  }, [filteredChampions, isAllLanes]);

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
            tierFilter={tierFilter}
            onSelectTierFilter={handleSelectTierFilter}
            laneMeta={laneMeta}
            onTierListFilterChange={onTierListFilterChange}
          />

          <RankedTierListCard
            tierLoading={tierLoading}
            tierData={tierData}
            tierError={tierError}
            tierGroups={tierGroups}
            search={deferredSearch}
            tierFilter={tierFilter}
            laneFilter={filters.lane}
            isAllLanes={isAllLanes}
            activeLaneMeta={activeLaneMeta}
            laneMeta={laneMeta}
            onSelectChampion={onSelectChampion}
            onRetryTierList={onRetryTierList}
          />
        </div>
      )}
    </div>
  );
});
