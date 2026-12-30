import { Suspense, lazy, memo, useCallback, type MouseEvent } from "react";
import type { RecentMatchInfo } from "../../types";
import { useTranslation } from "../../i18n";
import type { ItemMetadataMap } from "../../components/ui/BuildTooltips";
import type {
  AugmentMetadataMap,
  RuneMetadataMap,
  SpellMetadataMap,
} from "../../components/ui/MatchTooltips";
import { LoadingDots } from "../../components/ui/LoadingIndicators";
import { MatchRowSummary } from "./MatchRowSummary";
import type { ProfileChampionTarget } from "./profileHelpers";
import type { ScoreboardEntryState } from "./useMatchScoreboard";

const MatchScoreboardDrawer = lazy(() =>
  import("./MatchScoreboardDrawer").then((m) => ({ default: m.MatchScoreboardDrawer }))
);

interface MatchCardItemProps {
  match: RecentMatchInfo;
  isExpanded: boolean;
  scoreboardEntry?: ScoreboardEntryState;
  isLcuConnected: boolean;
  itemMetadata?: ItemMetadataMap;
  runeMetadata?: RuneMetadataMap;
  spellMetadata?: SpellMetadataMap;
  augmentMetadata?: AugmentMetadataMap;
  registerCardRef: (gameId: number, el: HTMLDivElement | null) => void;
  onToggleExpand: (gameId: number) => void;
  onRetryScoreboard: (gameId: number) => void;
  onOpenChampionBuild?: (target: ProfileChampionTarget) => void;
}

export const MatchCardItem = memo(function MatchCardItem({
  match,
  isExpanded,
  scoreboardEntry,
  isLcuConnected,
  itemMetadata,
  runeMetadata,
  spellMetadata,
  augmentMetadata,
  registerCardRef,
  onToggleExpand,
  onRetryScoreboard,
  onOpenChampionBuild,
}: MatchCardItemProps) {
  const resultClass = match.remake ? "remake" : match.win ? "win" : "loss";

  const handleCardRef = useCallback(
    (el: HTMLDivElement | null) => {
      registerCardRef(match.game_id, el);
    },
    [registerCardRef, match.game_id]
  );

  const handleToggle = useCallback(() => {
    onToggleExpand(match.game_id);
  }, [onToggleExpand, match.game_id]);

  const handleRowClick = useCallback(
    (event: MouseEvent<HTMLDivElement>) => {
      if ((event.target as HTMLElement).closest("button")) return;
      onToggleExpand(match.game_id);
    },
    [onToggleExpand, match.game_id]
  );

  const handleRetry = useCallback(() => {
    onRetryScoreboard(match.game_id);
  }, [onRetryScoreboard, match.game_id]);

  return (
    <div
      ref={handleCardRef}
      className={`match-card ${resultClass} ${isExpanded ? "expanded" : ""}`}
      data-testid={`match-item-${match.game_id}`}
    >
      <div className="match-row" onClick={handleRowClick}>
        <button
          type="button"
          className="match-row-btn"
          onClick={handleToggle}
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

      {isExpanded && scoreboardEntry && (
        <Suspense fallback={null}>
          <MatchScoreboardDrawer
            match={match}
            entry={scoreboardEntry}
            isLcuConnected={isLcuConnected}
            onRetry={handleRetry}
            onOpenChampionBuild={onOpenChampionBuild}
          />
        </Suspense>
      )}
    </div>
  );
});

interface ProfileMatchesListBodyProps {
  filteredMatches: RecentMatchInfo[];
  expandedGameId: number | null;
  expandedScoreboardEntry?: ScoreboardEntryState;
  deferredSearch: string;
  isLcuConnected: boolean;
  itemMetadata?: ItemMetadataMap;
  runeMetadata?: RuneMetadataMap;
  spellMetadata?: SpellMetadataMap;
  augmentMetadata?: AugmentMetadataMap;
  hasMore: boolean;
  canLoadMore: boolean;
  isLoadingMore: boolean;
  loadMoreError: string | null;
  onLoadMore?: () => void;
  registerCardRef: (gameId: number, el: HTMLDivElement | null) => void;
  onToggleExpand: (gameId: number) => void;
  onRetryScoreboard: (gameId: number) => void;
  onOpenChampionBuild?: (target: ProfileChampionTarget) => void;
}

export const ProfileMatchesListBody = memo(function ProfileMatchesListBody({
  filteredMatches,
  expandedGameId,
  expandedScoreboardEntry,
  deferredSearch,
  isLcuConnected,
  itemMetadata,
  runeMetadata,
  spellMetadata,
  augmentMetadata,
  hasMore,
  canLoadMore,
  isLoadingMore,
  loadMoreError,
  onLoadMore,
  registerCardRef,
  onToggleExpand,
  onRetryScoreboard,
  onOpenChampionBuild,
}: ProfileMatchesListBodyProps) {
  const { t } = useTranslation();
  const trimmedSearch = deferredSearch.trim();

  return (
    <div className="matches-scroll-list" data-testid="recent-matches-list">
      {filteredMatches.length > 0 ? (
        filteredMatches.map((match) => {
          const isExpanded = expandedGameId === match.game_id;
          return (
            <MatchCardItem
              key={match.game_id}
              match={match}
              isExpanded={isExpanded}
              scoreboardEntry={isExpanded ? expandedScoreboardEntry : undefined}
              isLcuConnected={isLcuConnected}
              itemMetadata={itemMetadata}
              runeMetadata={runeMetadata}
              spellMetadata={spellMetadata}
              augmentMetadata={augmentMetadata}
              registerCardRef={registerCardRef}
              onToggleExpand={onToggleExpand}
              onRetryScoreboard={onRetryScoreboard}
              onOpenChampionBuild={onOpenChampionBuild}
            />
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
              onClick={onLoadMore}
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
  );
});
