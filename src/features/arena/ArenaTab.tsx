import { memo, startTransition, useCallback, useDeferredValue, useEffect, useMemo, useState } from "react";
import { useTranslation } from "../../i18n";
import { useSubviewTransition } from "../../hooks/useSubviewTransition";
import type {
  ArenaChampionEntry,
  ArenaTierListResponse,
  ChampionBuild,
} from "../../types";
import { normalizeChampionSearch } from "../../utils/championSearch";
import { normalizeChampionTier } from "../../components/ui/championTier";
import { getChampionTierLabel } from "../aram/aramHelpers";
import { ArenaFilters, normalizeArenaTierFilter } from "./arenaStorage";
import { groupArenaByTier } from "./arenaHelpers";
import { ArenaToolbarCard } from "./ArenaToolbarCard";
import { ArenaTierListCard } from "./ArenaTierListCard";
import { ArenaChampionDetail } from "./ArenaChampionDetail";

export * from "./arenaHelpers";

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
}: ArenaTabProps) {
  const { t } = useTranslation();
  const [search, setSearch] = useState("");
  const [tierFilter, setTierFilter] = useState<string>(() =>
    normalizeArenaTierFilter(savedChampionTierFilter)
  );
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

  const filteredChampions = useMemo(() => {
    const raw = tierData?.champions ?? [];
    const query = normalizeChampionSearch(deferredSearch);

    return raw.filter((c) => {
      if (tierFilter !== "all" && String(normalizeChampionTier(c.tier)) !== tierFilter) return false;
      if (query && !normalizeChampionSearch(c.name).includes(query)) return false;
      return true;
    });
  }, [tierData?.champions, tierFilter, deferredSearch]);

  const tierGroups = useMemo(() => groupArenaByTier(filteredChampions), [filteredChampions]);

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
            tierFilter={tierFilter}
            onSelectTierFilter={handleSelectTierFilter}
            onPatchChange={onPatchChange}
          />

          <ArenaTierListCard
            tierLoading={tierLoading}
            tierData={tierData}
            tierError={tierError}
            tierGroups={tierGroups}
            search={deferredSearch}
            tierFilter={tierFilter}
            onSelectChampion={onSelectChampion}
            onRetryTierList={onRetryTierList}
          />
        </div>
      )}
    </div>
  );
});
