import { memo, useCallback, useDeferredValue, useMemo, useState } from "react";
import "./ProfileMasteriesView.css";
import type { ChampionMasteryInfo, RecentMatchInfo } from "../../types";
import { useTranslation } from "../../i18n";
import { SearchInput } from "../../components/ui/SearchInput";
import {
  computeMasterySummary,
  computeRecentChampionPool,
  filterAndSortMasteries,
  type MasteryQuickFilter,
  type MasterySortKey,
  type MergedProfileChampionMeta,
  type ProfileChampionTarget,
  type RecentPoolEntry,
} from "./profileHelpers";
import { ProfileMasteryCatalogCard } from "./ProfileMasteryCatalogCard";

interface ProfileMasteriesViewProps {
  masteries: ChampionMasteryInfo[];
  recentMatches: RecentMatchInfo[];
  favoriteChampionIds?: ReadonlySet<number>;
  onToggleFavoriteChampion?: (championId: number) => void;
  championMetaMap?: ReadonlyMap<number, MergedProfileChampionMeta>;
  onSelectChampion?: (target: ProfileChampionTarget) => void;
}

const FILTER_OPTIONS: ReadonlyArray<{
  key: MasteryQuickFilter;
  labelKey:
    | "profile.masteriesFilterAll"
    | "profile.masteriesFilterFavorites"
    | "profile.masteriesFilterMeta"
    | "profile.masteriesFilterRecent";
}> = [
  { key: "all", labelKey: "profile.masteriesFilterAll" },
  { key: "favorites", labelKey: "profile.masteriesFilterFavorites" },
  { key: "meta", labelKey: "profile.masteriesFilterMeta" },
  { key: "recent", labelKey: "profile.masteriesFilterRecent" },
];

const SORT_OPTIONS: ReadonlyArray<{
  key: MasterySortKey;
  labelKey:
    | "profile.masteriesSortPoints"
    | "profile.masteriesSortLevel"
    | "profile.masteriesSortRecent"
    | "profile.masteriesSortName"
    | "profile.masteriesSortMeta";
}> = [
  { key: "points", labelKey: "profile.masteriesSortPoints" },
  { key: "level", labelKey: "profile.masteriesSortLevel" },
  { key: "recent", labelKey: "profile.masteriesSortRecent" },
  { key: "name", labelKey: "profile.masteriesSortName" },
  { key: "meta", labelKey: "profile.masteriesSortMeta" },
];

export const ProfileMasteriesView = memo(function ProfileMasteriesView({
  masteries,
  recentMatches,
  favoriteChampionIds,
  onToggleFavoriteChampion,
  championMetaMap,
  onSelectChampion,
}: ProfileMasteriesViewProps) {
  const { t, locale, formatNumber } = useTranslation();
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const [quickFilter, setQuickFilter] = useState<MasteryQuickFilter>("all");
  const [sortBy, setSortBy] = useState<MasterySortKey>("points");

  const summary = useMemo(() => computeMasterySummary(masteries), [masteries]);
  const recentStatsByChamp = useMemo(() => {
    const map = new Map<number, RecentPoolEntry>();
    for (const entry of computeRecentChampionPool(recentMatches, Number.MAX_SAFE_INTEGER)) {
      map.set(entry.championId, entry);
    }
    return map;
  }, [recentMatches]);
  const recentChampionIds = useMemo(() => new Set(recentStatsByChamp.keys()), [recentStatsByChamp]);

  const filterCounts = useMemo(() => {
    let favorites = 0; let inMeta = 0; let recent = 0;
    for (const m of masteries) {
      const meta = championMetaMap?.get(m.champion_id);
      if (favoriteChampionIds?.has(m.champion_id)) favorites += 1;
      if (meta?.isInMeta) inMeta += 1;
      if (recentChampionIds.has(m.champion_id)) recent += 1;
    }
    return { all: masteries.length, favorites, meta: inMeta, recent };
  }, [masteries, favoriteChampionIds, championMetaMap, recentChampionIds]);

  const visibleMasteries = useMemo(
    () =>
      filterAndSortMasteries(masteries, deferredQuery, sortBy, locale, {
        quickFilter,
        favoriteChampionIds,
        championMetaMap,
        recentChampionIds,
      }),
    [masteries, deferredQuery, sortBy, locale, quickFilter, favoriteChampionIds, championMetaMap, recentChampionIds]
  );

  const handleSearchSubmit = useCallback(() => {
    if (!onSelectChampion) return;
    const list =
      query === deferredQuery
        ? visibleMasteries
        : filterAndSortMasteries(masteries, query, sortBy, locale, {
            quickFilter,
            favoriteChampionIds,
            championMetaMap,
            recentChampionIds,
          });
    const first = list[0];
    if (!first || first.champion_id <= 0) return;
    onSelectChampion({
      championId: first.champion_id,
      championName: first.champion_name,
      championIconUrl: first.champion_icon_url,
    });
  }, [onSelectChampion, query, deferredQuery, visibleMasteries, masteries, sortBy, locale, quickFilter, favoriteChampionIds, championMetaMap, recentChampionIds]);

  return (
    <section className="card profile-masteries-view" data-testid="profile-masteries-view">
      <div className="masteries-view-header">
        <div className="masteries-view-top-row">
          <div className="masteries-view-title-group">
            <h3>{t("profile.masteriesModalTitle")}</h3>
            <span className="profile-card-subtitle">{t("profile.masteriesModalSubtitle")}</span>
          </div>

          <div className="masteries-summary-strip">
            <div className="masteries-summary-stat">
              <span className="masteries-summary-label">{t("profile.masteriesTotalLevel")}</span>
              <strong className="masteries-summary-value" data-testid="masteries-total-level">{formatNumber(summary.totalLevel)}</strong>
            </div>
            <div className="masteries-summary-stat">
              <span className="masteries-summary-label">{t("profile.masteriesTotalPoints")}</span>
              <strong className="masteries-summary-value" data-testid="masteries-total-points">{formatNumber(summary.totalPoints)}</strong>
            </div>
            <div className="masteries-summary-stat">
              <span className="masteries-summary-label">{t("profile.masteriesEnabledChamps")}</span>
              <strong className="masteries-summary-value" data-testid="masteries-total-champions">{formatNumber(summary.championCount)}</strong>
            </div>
          </div>
        </div>

        <div className="masteries-controls-bar">
          <SearchInput
            value={query}
            onChange={setQuery}
            onSubmit={handleSearchSubmit}
            placeholder={t("profile.masteriesSearchPlaceholder")}
            ariaLabel={t("profile.masteriesSearchAria")}
            className="masteries-search-box"
            testId="masteries-search-input"
          />

          <div className="masteries-filter-group" role="group" aria-label={t("profile.masteriesFilterAria")} data-testid="masteries-quick-filters">
            {FILTER_OPTIONS.map((opt) => (
              <button
                key={opt.key}
                type="button"
                className={`mode-chip${quickFilter === opt.key ? " active" : ""}`}
                data-testid={`masteries-filter-${opt.key}`}
                aria-pressed={quickFilter === opt.key}
                onClick={() => setQuickFilter(opt.key)}
              >
                {t(opt.labelKey)} ({filterCounts[opt.key]})
              </button>
            ))}
          </div>

          <div className="masteries-sort-group" role="group" aria-label={t("profile.masteriesSortAria")} data-testid="masteries-sort-group">
            {SORT_OPTIONS.map((opt) => (
              <button
                key={opt.key}
                type="button"
                className={`masteries-sort-btn${sortBy === opt.key ? " active" : ""}`}
                data-testid={`masteries-sort-${opt.key}`}
                aria-pressed={sortBy === opt.key}
                onClick={() => setSortBy(opt.key)}
              >
                {t(opt.labelKey)}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="masteries-catalog-scroll" data-testid="masteries-catalog-list">
        {visibleMasteries.length > 0 ? (
          <div className="masteries-catalog-grid">
            {visibleMasteries.map((mastery) => {
              const meta = championMetaMap?.get(mastery.champion_id);
              const isFavorite = favoriteChampionIds?.has(mastery.champion_id) ?? false;
              return (
                <ProfileMasteryCatalogCard
                  key={mastery.champion_id}
                  mastery={mastery}
                  meta={meta}
                  isFavorite={isFavorite}
                  recentStat={recentStatsByChamp.get(mastery.champion_id)}
                  onToggleFavoriteChampion={onToggleFavoriteChampion}
                  onSelectChampion={onSelectChampion}
                />
              );
            })}
          </div>
        ) : (
          <div className="masteries-empty-state" data-testid="masteries-empty-state">
            {deferredQuery.trim()
              ? t("profile.masteriesNoResults", { query: deferredQuery.trim() })
              : quickFilter !== "all"
                ? t("profile.masteriesEmptyFilter")
                : t("profile.noMasteries")}
          </div>
        )}
      </div>
    </section>
  );
});
