import { memo, useMemo, useState } from "react";
import { useTranslation } from "../../i18n";
import { useSubviewTransition } from "../../hooks/useSubviewTransition";
import type { AramAugmentEntry, SpellMetadata } from "../../types";
import { normalizeChampionSearch } from "../../utils/championSearch";
import {
  AramTabProps,
  AugmentRarityFilter,
  getChampionTierLabel,
  sortAugmentsBestToWorst,
} from "./aramHelpers";
import { AramModeChooser } from "./AramModeChooser";
import { AramClassicView } from "./AramClassicView";
import { AramClassicChampionDetail } from "./AramClassicChampionDetail";
import { AramMayhemView } from "./AramMayhemView";

export * from "./aramHelpers";

const EMPTY_AUGMENTS_BY_CHAMPION: Record<string, AramAugmentEntry[]> = {};
const EMPTY_SPELLS: SpellMetadata[] = [];
const noop = () => {};

export const AramTab = memo(function AramTab({
  isActive,
  flashKey = "D",
  mode,
  tierList,
  classic,
  mayhem,
}: AramTabProps) {
  const { t } = useTranslation();
  const [aramSearch, setAramSearch] = useState("");
  const [mayhemChampSearch, setMayhemChampSearch] = useState("");
  const [augmentSearch, setAugmentSearch] = useState("");
  const [rarityFilter, setRarityFilter] = useState<AugmentRarityFilter>("all");

  const { savedMode, showChooser, onSelectMode } = mode;
  const activeMode = savedMode ?? "aram";
  const currentChampions = tierList.lists[activeMode] ?? [];
  const isLoadingList = Boolean(tierList.loading[activeMode]);
  const listError = tierList.errors[activeMode] ?? null;

  const selectedChampionKey = mayhem?.selectedChampionKey ?? null;
  const augmentsByChampion = mayhem?.augmentsByChampion ?? EMPTY_AUGMENTS_BY_CHAMPION;
  const selectedClassicChampion = classic?.selectedChampion ?? null;
  const classicBuild = classic?.build ?? null;

  const filteredAramChampions = useMemo(() => {
    const query = normalizeChampionSearch(aramSearch);
    if (!query) return currentChampions;
    return currentChampions.filter((c) => normalizeChampionSearch(c.name).includes(query));
  }, [currentChampions, aramSearch]);

  const filteredMayhemChampions = useMemo(() => {
    const query = normalizeChampionSearch(mayhemChampSearch);
    if (!query) return currentChampions;
    return currentChampions.filter((c) => normalizeChampionSearch(c.name).includes(query));
  }, [currentChampions, mayhemChampSearch]);

  const selectedChampion = useMemo(() => {
    if (!selectedChampionKey) return null;
    return currentChampions.find((c) => c.key === selectedChampionKey) ?? null;
  }, [currentChampions, selectedChampionKey]);

  const currentAugments = useMemo(() => {
    if (!selectedChampionKey) return [];
    const raw = augmentsByChampion[selectedChampionKey] ?? [];
    const sorted = sortAugmentsBestToWorst(raw);
    const query = normalizeChampionSearch(augmentSearch);

    return sorted.filter((aug) => {
      if (rarityFilter !== "all" && aug.rarity !== rarityFilter) return false;
      if (query && !normalizeChampionSearch(aug.name).includes(query)) return false;
      return true;
    });
  }, [selectedChampionKey, augmentsByChampion, rarityFilter, augmentSearch]);

  const activeMayhemBuild = selectedChampionKey
    ? mayhem?.buildsByChampion?.[selectedChampionKey.trim().toLowerCase()] ?? null
    : null;

  const classicDetailStatusTag = selectedClassicChampion
    ? selectedClassicChampion.rank > 0
      ? t("aram.classicDetailStatus", {
          tier: getChampionTierLabel(selectedClassicChampion.tier),
          rank: selectedClassicChampion.rank,
        })
      : t("aram.classicDetailStatusFallback")
    : t("aram.classicDetailStatusFallback");

  const subviewKey = showChooser
    ? "chooser"
    : activeMode === "aram"
      ? selectedClassicChampion
        ? `classic-detail:${selectedClassicChampion.id}`
        : "classic-list"
      : "mayhem";
  const subviewRank = showChooser
    ? 0
    : activeMode === "aram" && selectedClassicChampion
      ? 2
      : 1;
  const subviewMotionClass = useSubviewTransition(subviewKey, subviewRank, isActive, "depth");

  return (
    <div
      className={`tab-content ${isActive ? "active-tab" : "inactive-tab"}`}
      data-tab="aram"
      data-testid="view-aram"
      aria-hidden={!isActive}
    >
      {showChooser ? (
        <AramModeChooser
          savedMode={savedMode}
          onSelectMode={onSelectMode}
          motionClassName={subviewMotionClass}
        />
      ) : activeMode === "aram" ? (
        selectedClassicChampion ? (
          <AramClassicChampionDetail
            selectedChampion={selectedClassicChampion}
            championBuild={classicBuild}
            buildLoading={classic?.buildLoading ?? false}
            buildError={classic?.buildError ?? null}
            detailStatusTag={classicDetailStatusTag}
            orderedSpells={classic?.orderedSpells ?? EMPTY_SPELLS}
            flashKey={flashKey}
            selectedRunePageIndex={classic?.runePageIndex ?? 0}
            selectedBuildIndex={classic?.buildIndex ?? 0}
            onDetailFilterChange={(filterType, val) => classic?.onDetailFilterChange?.(filterType, val)}
            onBackToTierList={() => classic?.onBackToList?.()}
            onRetryBuild={() => classic?.onRetryBuild?.()}
            onSelectRunePage={(idx) => classic?.onSelectRunePage?.(idx)}
            onSelectBuild={(idx) => classic?.onSelectBuild?.(idx)}
            motionClassName={subviewMotionClass}
          />
        ) : (
          <AramClassicView
            currentChampions={currentChampions}
            filteredAramChampions={filteredAramChampions}
            isLoadingList={isLoadingList}
            listError={listError}
            aramSearch={aramSearch}
            onSearchChange={setAramSearch}
            onSelectChampion={classic?.onSelectChampion}
            onRetryTierList={tierList.onRetry}
            motionClassName={subviewMotionClass}
          />
        )
      ) : (
        <AramMayhemView
          currentChampions={currentChampions}
          filteredMayhemChampions={filteredMayhemChampions}
          isLoadingList={isLoadingList}
          listError={listError}
          mayhemChampSearch={mayhemChampSearch}
          onMayhemChampSearchChange={setMayhemChampSearch}
          selectedChampionKey={selectedChampionKey}
          selectedChampion={selectedChampion}
          onSelectChampion={mayhem?.onSelectChampion ?? noop}
          onRetryTierList={tierList.onRetry}
          rarityFilter={rarityFilter}
          onSelectRarityFilter={setRarityFilter}
          augmentSearch={augmentSearch}
          onAugmentSearchChange={setAugmentSearch}
          augmentsLoading={mayhem?.augmentsLoading ?? false}
          augmentsError={mayhem?.augmentsError ?? null}
          currentAugments={currentAugments}
          onRetryAugments={mayhem?.onRetryAugments ?? noop}
          activePanel={mayhem?.panel ?? "augments"}
          onSelectPanel={(panel) => mayhem?.onSelectPanel?.(panel)}
          mayhemBuild={activeMayhemBuild}
          mayhemBuildLoading={mayhem?.buildLoading ?? false}
          mayhemBuildError={mayhem?.buildError ?? null}
          mayhemOrderedSpells={mayhem?.orderedSpells ?? EMPTY_SPELLS}
          flashKey={flashKey}
          mayhemBuildIndex={mayhem?.buildIndex ?? 0}
          onSelectMayhemBuild={(idx) => mayhem?.onSelectBuild?.(idx)}
          onRetryMayhemBuild={mayhem?.onRetryBuild}
          isTabActive={isActive}
          motionClassName={subviewMotionClass}
        />
      )}
    </div>
  );
});
