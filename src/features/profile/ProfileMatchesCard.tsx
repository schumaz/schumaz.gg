import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import "./ProfileMatches.css";
import { RecentMatchInfo } from "../../types";
import { useTranslation } from "../../i18n";
import { normalizeChampionSearch } from "../../utils/championSearch";
import type { ItemMetadataMap } from "../../components/ui/BuildTooltips";
import type { AugmentMetadataMap, RuneMetadataMap, SpellMetadataMap } from "../../components/ui/MatchTooltips";
import { SearchInput } from "../../components/ui/SearchInput";
import { ProfileMatchesListBody } from "./MatchCardItem";
import { ProfileMatchesFilterSummary } from "./ProfileMatchesFilterSummary";
import { AvailableModeItem, type ProfileChampionTarget, type WinLossStats } from "./profileHelpers";
import { useMatchScoreboard } from "./useMatchScoreboard";

function scrollMatchCardIntoView(cardEl: HTMLDivElement | undefined): void {
  if (!cardEl || typeof cardEl.scrollIntoView !== "function") return;
  const reduced = typeof window !== "undefined" && (window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false);
  cardEl.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
}

interface ProfileMatchesCardProps {
  validMatches: RecentMatchInfo[];
  filteredMatches: RecentMatchInfo[];
  winLossStats?: WinLossStats;
  availableModes: AvailableModeItem[];
  activeMode: string;
  onSelectMode: (mode: string) => void;
  championSearch?: string;
  deferredChampionSearch?: string;
  onChampionSearchChange?: (value: string) => void;
  focusMatchRequest?: { gameId: number; seq: number } | null;
  itemMetadata?: ItemMetadataMap;
  runeMetadata?: RuneMetadataMap;
  spellMetadata?: SpellMetadataMap;
  augmentMetadata?: AugmentMetadataMap;
  isLcuConnected?: boolean;
  hasMore?: boolean;
  canLoadMore?: boolean;
  isLoadingMore?: boolean;
  loadMoreError?: string | null;
  onLoadMore?: () => void;
  onOpenChampionBuild?: (target: ProfileChampionTarget) => void;
  resetKey?: unknown;
}

export const ProfileMatchesCard = memo(function ProfileMatchesCard({
  validMatches,
  filteredMatches,
  winLossStats,
  availableModes,
  activeMode,
  onSelectMode,
  championSearch = "",
  deferredChampionSearch,
  onChampionSearchChange,
  focusMatchRequest = null,
  itemMetadata,
  runeMetadata,
  spellMetadata,
  augmentMetadata,
  isLcuConnected = true,
  hasMore = false,
  canLoadMore = false,
  isLoadingMore = false,
  loadMoreError = null,
  onLoadMore,
  onOpenChampionBuild,
  resetKey,
}: ProfileMatchesCardProps) {
  const { t, locale } = useTranslation();
  const [expandedGameId, setExpandedGameId] = useState<number | null>(null);
  const scoreboard = useMatchScoreboard(isLcuConnected, resetKey, locale);
  const matchCardRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const lastFocusSeqRef = useRef(0);
  const deferredSearch = deferredChampionSearch ?? championSearch;

  const registerCardRef = useCallback((gameId: number, el: HTMLDivElement | null) => {
    if (el) matchCardRefs.current.set(gameId, el);
    else matchCardRefs.current.delete(gameId);
  }, []);

  const handleToggleExpand = useCallback((gameId: number) => {
    setExpandedGameId((prev) => (prev === gameId ? null : gameId));
  }, []);

  const handleClearChampionSearch = useMemo(
    () => (onChampionSearchChange ? () => onChampionSearchChange("") : undefined),
    [onChampionSearchChange]
  );

  const handleSearchSubmit = useCallback(() => {
    const immediateQuery = normalizeChampionSearch(championSearch);
    const first =
      championSearch === deferredSearch
        ? filteredMatches[0]
        : validMatches.find((m) => {
            if (activeMode !== "all" && m.game_mode_key !== activeMode) return false;
            return !immediateQuery || normalizeChampionSearch(m.champion_name).includes(immediateQuery);
          });
    if (!first) return;
    setExpandedGameId(first.game_id);
    scrollMatchCardIntoView(matchCardRefs.current.get(first.game_id));
  }, [championSearch, deferredSearch, filteredMatches, validMatches, activeMode]);

  const expandedScoreboardEntry = useMemo(
    () => (expandedGameId !== null ? scoreboard.getEntry(expandedGameId) : undefined),
    [expandedGameId, scoreboard.getEntry]
  );

  useEffect(() => {
    setExpandedGameId(null);
  }, [resetKey, scoreboard.clearSeq]);

  useEffect(() => {
    if (!focusMatchRequest || focusMatchRequest.seq === lastFocusSeqRef.current) return;
    lastFocusSeqRef.current = focusMatchRequest.seq;
    if (!filteredMatches.some((m) => m.game_id === focusMatchRequest.gameId)) return;
    setExpandedGameId(focusMatchRequest.gameId);
    scrollMatchCardIntoView(matchCardRefs.current.get(focusMatchRequest.gameId));
  }, [focusMatchRequest, filteredMatches]);

  useEffect(() => {
    if (expandedGameId !== null) scoreboard.loadScoreboard(expandedGameId);
  }, [expandedGameId, isLcuConnected, locale, scoreboard.loadScoreboard]);

  return (
    <section className="card profile-matches-card" data-testid="profile-matches-fullwidth">
      <div className="profile-matches-header">
        <div className="profile-matches-header-top">
          <div>
            <h3>{t("profile.recentMatchesTitle")}</h3>
            <span className="profile-card-subtitle">
              {t("profile.showingMatches", { shown: filteredMatches.length, total: validMatches.length })}
            </span>
          </div>

          {onChampionSearchChange && (
            <SearchInput
              value={championSearch}
              onChange={onChampionSearchChange}
              onSubmit={handleSearchSubmit}
              placeholder={t("common.searchChampionPlaceholder")}
              ariaLabel={t("profile.searchMatchesAria")}
              clearAriaLabel={t("profile.clearSearchMatchesAria")}
              className="profile-matches-search"
              testId="profile-matches-search"
            />
          )}
        </div>

        <div className="profile-matches-controls-row">
          <div className="mode-filter-chips" role="group" aria-label={t("profile.filterMatchesAria")} data-testid="match-mode-filters">
            <button
              type="button"
              className={`mode-chip ${activeMode === "all" ? "active" : ""}`}
              onClick={() => onSelectMode("all")}
              aria-pressed={activeMode === "all"}
              data-testid="mode-filter-all"
            >
              {t("profile.allModes", { count: validMatches.length })}
            </button>
            {availableModes.map((mode) => (
              <button
                key={mode.key}
                type="button"
                className={`mode-chip ${activeMode === mode.key ? "active" : ""}`}
                onClick={() => onSelectMode(mode.key)}
                aria-pressed={activeMode === mode.key}
                data-testid={`mode-filter-${mode.key}`}
              >
                {mode.label} ({mode.count})
              </button>
            ))}
          </div>

          <ProfileMatchesFilterSummary
            filteredMatches={filteredMatches}
            winLossStats={winLossStats}
            activeMode={activeMode}
            championSearch={deferredSearch}
            onClearChampionSearch={handleClearChampionSearch}
          />
        </div>
      </div>

      <ProfileMatchesListBody
        filteredMatches={filteredMatches}
        expandedGameId={expandedGameId}
        expandedScoreboardEntry={expandedScoreboardEntry}
        deferredSearch={deferredSearch}
        isLcuConnected={isLcuConnected}
        itemMetadata={itemMetadata}
        runeMetadata={runeMetadata}
        spellMetadata={spellMetadata}
        augmentMetadata={augmentMetadata}
        hasMore={hasMore}
        canLoadMore={canLoadMore}
        isLoadingMore={isLoadingMore}
        loadMoreError={loadMoreError}
        onLoadMore={onLoadMore}
        registerCardRef={registerCardRef}
        onToggleExpand={handleToggleExpand}
        onRetryScoreboard={scoreboard.retryScoreboard}
        onOpenChampionBuild={onOpenChampionBuild}
      />
    </section>
  );
});
