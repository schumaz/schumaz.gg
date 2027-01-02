import { memo, startTransition, useCallback, useDeferredValue, useEffect, useMemo, useState } from "react";
import "../../styles/TierListShared.css";
import "../../styles/TierListPillsStates.css";
import "../champ-select/ChampSelect.css";
import "./AramTab.css";
import "./AramMayhem.css";
import "./AramMayhemResponsive.css";
import { useTranslation } from "../../i18n";
import { useSubviewTransition } from "../../hooks/useSubviewTransition";
import type { AramAugmentEntry, AramChampionRank, SpellMetadata } from "../../types";
import { normalizeChampionSearch } from "../../utils/championSearch";
import { AramSortBy, AramTabProps, AugmentRarityFilter, filterAramChampions, getChampionTierLabel, sortAramChampions, sortAugmentsBestToWorst } from "./aramHelpers";
import { AramModeChooser } from "./AramModeChooser";
import { AramClassicView } from "./AramClassicView";
import { AramClassicChampionDetail } from "./AramClassicChampionDetail";
import { AramMayhemView } from "./AramMayhemView";

export * from "./aramHelpers";

const EMPTY_AUGMENTS_BY_CHAMPION: Record<string, AramAugmentEntry[]> = {};
const EMPTY_AUGMENTS: AramAugmentEntry[] = [];
const EMPTY_CHAMPIONS: AramChampionRank[] = [];
const EMPTY_SPELLS: SpellMetadata[] = [];
const EMPTY_FAVORITES: ReadonlySet<number> = new Set();
const noop = () => {};

export const AramTab = memo(function AramTab({
  isActive,
  flashKey = "D",
  mode,
  tierList,
  classic,
  mayhem,
  favoriteChampionIds = EMPTY_FAVORITES,
  onToggleFavoriteChampion,
}: AramTabProps) {
  const { t } = useTranslation();
  const [aramSearch, setAramSearch] = useState("");
  const [aramTierFilter, setAramTierFilter] = useState<string>("all");
  const [aramSortBy, setAramSortBy] = useState<AramSortBy>("default");
  const [aramFavoritesOnly, setAramFavoritesOnly] = useState(false);
  const [mayhemChampSearch, setMayhemChampSearch] = useState("");
  const [mayhemFavoritesOnly, setMayhemFavoritesOnly] = useState(false);
  const [augmentSearch, setAugmentSearch] = useState("");
  const [rarityFilter, setRarityFilter] = useState<AugmentRarityFilter>("all");
  const deferredAramSearch = useDeferredValue(aramSearch);
  const deferredMayhemChampSearch = useDeferredValue(mayhemChampSearch);
  const deferredAugmentSearch = useDeferredValue(augmentSearch);

  const handleSelectAramTierFilter = useCallback((next: string) => {
    startTransition(() => setAramTierFilter(next));
  }, []);

  const handleSelectAramSortBy = useCallback((next: AramSortBy) => {
    startTransition(() => setAramSortBy(next));
  }, []);

  const handleToggleAramFavoritesOnly = useCallback(() => {
    startTransition(() => setAramFavoritesOnly((prev) => !prev));
  }, []);

  const handleToggleMayhemFavoritesOnly = useCallback(() => {
    startTransition(() => setMayhemFavoritesOnly((prev) => !prev));
  }, []);

  const handleSelectRarityFilter = useCallback((next: AugmentRarityFilter) => {
    startTransition(() => setRarityFilter(next));
  }, []);

  const { savedMode, showChooser, onSelectMode } = mode;
  const activeMode = savedMode ?? "aram";
  const currentChampions = tierList.lists[activeMode] ?? EMPTY_CHAMPIONS;
  const isLoadingList = Boolean(tierList.loading[activeMode]);
  const listError = tierList.errors[activeMode] ?? null;

  const selectedChampionKey = mayhem?.selectedChampionKey ?? null;
  useEffect(() => {
    setAugmentSearch("");
  }, [selectedChampionKey]);
  const augmentsByChampion = mayhem?.augmentsByChampion ?? EMPTY_AUGMENTS_BY_CHAMPION;
  const selectedClassicChampion = classic?.selectedChampion ?? null;
  const classicBuild = classic?.build ?? null;

  const activeAramFavorites = aramFavoritesOnly ? favoriteChampionIds : null;

  const filteredAramChampions = useMemo(
    () =>
      sortAramChampions(
        filterAramChampions(currentChampions, aramTierFilter, deferredAramSearch, activeAramFavorites),
        aramSortBy
      ),
    [currentChampions, aramTierFilter, deferredAramSearch, activeAramFavorites, aramSortBy]
  );

  const handleAramSearchSubmit = useCallback(() => {
    const first =
      aramSearch === deferredAramSearch
        ? filteredAramChampions[0]
        : sortAramChampions(
            filterAramChampions(currentChampions, aramTierFilter, aramSearch, activeAramFavorites),
            aramSortBy
          )[0];
    if (first) classic?.onSelectChampion?.(first);
  }, [aramSearch, deferredAramSearch, filteredAramChampions, currentChampions, aramTierFilter, activeAramFavorites, aramSortBy, classic]);

  const filteredMayhemChampions = useMemo(() => {
    const query = normalizeChampionSearch(deferredMayhemChampSearch);
    return currentChampions.filter((c) => {
      if (mayhemFavoritesOnly && !favoriteChampionIds.has(c.id)) return false;
      if (query && !normalizeChampionSearch(c.name).includes(query)) return false;
      return true;
    });
  }, [currentChampions, deferredMayhemChampSearch, mayhemFavoritesOnly, favoriteChampionIds]);

  const selectedChampion = useMemo(() => {
    if (!selectedChampionKey) return null;
    return currentChampions.find((c) => c.key === selectedChampionKey) ?? null;
  }, [currentChampions, selectedChampionKey]);

  const sortedAugments = useMemo(() => {
    if (!selectedChampionKey) return EMPTY_AUGMENTS;
    return sortAugmentsBestToWorst(augmentsByChampion[selectedChampionKey] ?? EMPTY_AUGMENTS);
  }, [selectedChampionKey, augmentsByChampion]);

  const currentAugments = useMemo(() => {
    const query = normalizeChampionSearch(deferredAugmentSearch);
    return sortedAugments.filter((aug) => {
      if (rarityFilter !== "all" && aug.rarity !== rarityFilter) return false;
      if (query && !normalizeChampionSearch(aug.name).includes(query)) return false;
      return true;
    });
  }, [sortedAugments, rarityFilter, deferredAugmentSearch]);

  const activeMayhemBuild = selectedChampionKey
    ? mayhem?.buildsByChampion?.[selectedChampionKey.trim().toLowerCase()] ?? null
    : null;

  const classicDetailStatusTag = selectedClassicChampion
    ? selectedClassicChampion.rank > 0
      ? t("aram.classicDetailStatus", { tier: getChampionTierLabel(selectedClassicChampion.tier), rank: selectedClassicChampion.rank })
      : t("aram.classicDetailStatusFallback")
    : t("aram.classicDetailStatusFallback");

  const subviewKey = showChooser ? "chooser" : activeMode === "aram" ? (selectedClassicChampion ? `classic-detail:${selectedClassicChampion.id}` : "classic-list") : "mayhem";
  const subviewRank = showChooser ? 0 : activeMode === "aram" && selectedClassicChampion ? 2 : 1;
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
            selectedSpellPairIndex={classic?.spellPairIndex ?? 0}
            selectedRunePageIndex={classic?.runePageIndex ?? 0}
            selectedBuildIndex={classic?.buildIndex ?? 0}
            onDetailFilterChange={classic?.onDetailFilterChange ?? noop}
            onBackToTierList={classic?.onBackToList ?? noop}
            onRetryBuild={classic?.onRetryBuild ?? noop}
            onSelectSpellPair={classic?.onSelectSpellPair}
            onSelectRunePage={classic?.onSelectRunePage ?? noop}
            onSelectBuild={classic?.onSelectBuild ?? noop}
            isFavorite={favoriteChampionIds.has(selectedClassicChampion.id)}
            onToggleFavorite={onToggleFavoriteChampion ? () => onToggleFavoriteChampion(selectedClassicChampion.id) : undefined}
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
            onSearchSubmit={handleAramSearchSubmit}
            tierFilter={aramTierFilter}
            onSelectTierFilter={handleSelectAramTierFilter}
            sortBy={aramSortBy}
            onSelectSortBy={handleSelectAramSortBy}
            favoritesOnly={aramFavoritesOnly}
            favoriteChampionIds={favoriteChampionIds}
            onToggleFavoritesOnly={handleToggleAramFavoritesOnly}
            onToggleFavoriteChampion={onToggleFavoriteChampion}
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
          favoritesOnly={mayhemFavoritesOnly}
          favoriteChampionIds={favoriteChampionIds}
          onToggleFavoritesOnly={handleToggleMayhemFavoritesOnly}
          onToggleFavoriteChampion={onToggleFavoriteChampion}
          selectedChampionKey={selectedChampionKey}
          selectedChampion={selectedChampion}
          onSelectChampion={mayhem?.onSelectChampion ?? noop}
          onRetryTierList={tierList.onRetry}
          rarityFilter={rarityFilter}
          onSelectRarityFilter={handleSelectRarityFilter}
          augmentSearch={augmentSearch}
          onAugmentSearchChange={setAugmentSearch}
          augmentsLoading={mayhem?.augmentsLoading ?? false}
          augmentsError={mayhem?.augmentsError ?? null}
          currentAugments={currentAugments}
          onRetryAugments={mayhem?.onRetryAugments ?? noop}
          activePanel={mayhem?.panel ?? "augments"}
          onSelectPanel={mayhem?.onSelectPanel ?? noop}
          mayhemBuild={activeMayhemBuild}
          mayhemBuildLoading={mayhem?.buildLoading ?? false}
          mayhemBuildError={mayhem?.buildError ?? null}
          mayhemOrderedSpells={mayhem?.orderedSpells ?? EMPTY_SPELLS}
          flashKey={flashKey}
          mayhemSpellPairIndex={mayhem?.spellPairIndex ?? 0}
          mayhemBuildIndex={mayhem?.buildIndex ?? 0}
          onSelectMayhemSpellPair={mayhem?.onSelectSpellPair}
          onSelectMayhemBuild={mayhem?.onSelectBuild ?? noop}
          onRetryMayhemBuild={mayhem?.onRetryBuild ?? noop}
          isTabActive={isActive}
          motionClassName={subviewMotionClass}
        />
      )}
    </div>
  );
});
