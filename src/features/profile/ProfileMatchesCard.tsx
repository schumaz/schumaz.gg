import { Suspense, lazy, memo, useEffect, useRef, useState } from "react";
import "./ProfileMatches.css";
import { RecentMatchInfo } from "../../types";
import { useTranslation } from "../../i18n";
import type { ItemMetadataMap } from "../../components/ui/BuildTooltips";
import type { AugmentMetadataMap, RuneMetadataMap, SpellMetadataMap } from "../../components/ui/MatchTooltips";
import { LoadingDots } from "../../components/ui/LoadingIndicators";
import { SearchInput } from "../../components/ui/SearchInput";
import { MatchRowSummary } from "./MatchRowSummary";
import { ProfileMatchesFilterSummary } from "./ProfileMatchesFilterSummary";
import { AvailableModeItem, type ProfileChampionTarget } from "./profileHelpers";
import { useMatchScoreboard } from "./useMatchScoreboard";

const MatchScoreboardDrawer = lazy(() =>
  import("./MatchScoreboardDrawer").then((m) => ({ default: m.MatchScoreboardDrawer }))
);

interface ProfileMatchesCardProps {
  validMatches: RecentMatchInfo[];
  filteredMatches: RecentMatchInfo[];
  availableModes: AvailableModeItem[];
  activeMode: string;
  onSelectMode: (mode: string) => void;
  championSearch?: string;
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
  availableModes,
  activeMode,
  onSelectMode,
  championSearch = "",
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
  const trimmedSearch = championSearch.trim();

  useEffect(() => {
    setExpandedGameId(null);
  }, [resetKey]);

  useEffect(() => {
    if (!focusMatchRequest || focusMatchRequest.seq === lastFocusSeqRef.current) return;
    lastFocusSeqRef.current = focusMatchRequest.seq;
    if (!filteredMatches.some((m) => m.game_id === focusMatchRequest.gameId)) return;
    setExpandedGameId(focusMatchRequest.gameId);
    const cardEl = matchCardRefs.current.get(focusMatchRequest.gameId);
    if (cardEl && typeof cardEl.scrollIntoView === "function") {
      const reduced = typeof window !== "undefined" && (window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false);
      cardEl.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
    }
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
            activeMode={activeMode}
            championSearch={championSearch}
            onClearChampionSearch={onChampionSearchChange ? () => onChampionSearchChange("") : undefined}
          />
        </div>
      </div>

        <div className="matches-scroll-list" data-testid="recent-matches-list">
          {filteredMatches.length > 0 ? (
            filteredMatches.map((match) => {
              const isExpanded = expandedGameId === match.game_id;
              const resultClass = match.remake ? "remake" : match.win ? "win" : "loss";

              return (
                <div
                  key={match.game_id}
                  ref={(el) => {
                    if (el) matchCardRefs.current.set(match.game_id, el);
                    else matchCardRefs.current.delete(match.game_id);
                  }}
                  className={`match-card ${resultClass} ${isExpanded ? "expanded" : ""}`}
                  data-testid={`match-item-${match.game_id}`}
                >
                  <div
                    className="match-row"
                    onClick={(event) => {
                      if ((event.target as HTMLElement).closest("button")) return;
                      setExpandedGameId(isExpanded ? null : match.game_id);
                    }}
                  >
                    <button
                      type="button"
                      className="match-row-btn"
                      onClick={() => setExpandedGameId(isExpanded ? null : match.game_id)}
                      aria-expanded={isExpanded}
                      aria-label={`${match.champion_name} · ${match.game_mode_label}`}
                    />
                    <MatchRowSummary
                      match={match}
                      itemMetadata={itemMetadata}
                      runeMetadata={runeMetadata}
                      spellMetadata={spellMetadata}
                      augmentMetadata={augmentMetadata}
                      onOpenChampionBuild={onOpenChampionBuild}
                    />
                  </div>

                  {isExpanded && (
                    <Suspense fallback={null}>
                      <MatchScoreboardDrawer
                        match={match}
                        entry={scoreboard.getEntry(match.game_id)}
                        isLcuConnected={isLcuConnected}
                        onRetry={() => scoreboard.retryScoreboard(match.game_id)}
                        onOpenChampionBuild={onOpenChampionBuild}
                      />
                    </Suspense>
                  )}
                </div>
              );
            })
          ) : (
            <div className="matches-empty" data-testid="matches-empty-state">
              <p className="text-muted">
                {trimmedSearch
                  ? t("profile.noMatchesSearch", { query: trimmedSearch })
                  : t("profile.noMatchesMode")}
              </p>
            </div>
          )}

          {(hasMore || loadMoreError) && (
            <div className="matches-pagination-footer">
              {loadMoreError && (
                <p className="matches-load-more-error" role="alert" data-testid="load-more-matches-error">
                  {loadMoreError}
                </p>
              )}
              {hasMore && (
                <button
                  type="button"
                  className="matches-load-more-btn"
                  data-testid="load-more-matches-btn"
                  disabled={!canLoadMore || isLoadingMore}
                  onClick={() => onLoadMore?.()}
                >
                  {isLoadingMore ? (
                    <>
                      <span>{t("profile.loadingMoreMatches")}</span>
                      <LoadingDots variant="inline" size="sm" testId="load-more-matches-dots" />
                    </>
                  ) : (
                    t("profile.loadMoreMatches")
                  )}
                </button>
              )}
            </div>
          )}
        </div>
      </section>
  );
});
