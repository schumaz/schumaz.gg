import { CSSProperties, memo, startTransition, useCallback, useDeferredValue, useEffect, useMemo, useState } from "react";
import { useTranslation } from "../../i18n";
import { PlayerProfile, SummonerInfo } from "../../types";
import { useSubviewTransition } from "../../hooks/useSubviewTransition";
import { normalizeChampionSearch } from "../../utils/championSearch";
import { profileBlurPercentToPx } from "../settings/preferencesStorage";
import { InlineErrorAlert } from "../../components/ui/InlineErrorAlert";
import { IdleIsland } from "../champ-select/IdleState";
import {
  computeAvailableModes,
  computeHighlightedChampion,
  computeWinLossStats,
  filterValidMatchList,
  type MergedProfileChampionMeta,
  type ProfileChampionTarget,
  resolveAllMasteries,
} from "./profileHelpers";
import { ProfileHeroCard, type ProfileSubTab } from "./ProfileHeroCard";
import { ProfileMasteriesView } from "./ProfileMasteriesView";
import { ProfileMatchesCard } from "./ProfileMatchesCard";
import { ProfileOverviewView } from "./ProfileOverviewView";
import { useMatchHistoryPagination } from "./useMatchHistoryPagination";

interface ProfileTabProps {
  summoner: SummonerInfo | null;
  profile: PlayerProfile | null;
  loading: boolean;
  errorMsg: string | null;
  onRefresh: () => void;
  refreshCooldownUntilMs?: number;
  refreshCooldownSecs?: number;
  profileBlur?: number;
  wallpaperVisible?: boolean;
  isActive?: boolean;
  activeSubTab?: ProfileSubTab;
  onSelectSubTab?: (tab: ProfileSubTab) => void;
  savedModeFilter?: string;
  onModeFilterChange?: (mode: string) => void;
  onOpenChampionBuild?: (target: ProfileChampionTarget) => void;
  favoriteChampionIds?: ReadonlySet<number>;
  onToggleFavoriteChampion?: (championId: number) => void;
  championMetaMap?: ReadonlyMap<number, MergedProfileChampionMeta>;
}

const SUBTAB_RANK: Record<ProfileSubTab, number> = { overview: 0, matches: 1, masteries: 2 };

const PROFILE_IDLE_ICON = (
  <svg viewBox="0 0 24 24" width="42" height="42" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
    <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
    <circle cx="12" cy="7" r="4" />
  </svg>
);

export const ProfileTab = memo(function ProfileTab({
  summoner, profile, loading, errorMsg, onRefresh, refreshCooldownUntilMs, refreshCooldownSecs,
  profileBlur = 10, wallpaperVisible = true, isActive = true,
  activeSubTab: controlledSubTab, onSelectSubTab: onSelectSubTabProp,
  savedModeFilter, onModeFilterChange, onOpenChampionBuild,
  favoriteChampionIds, onToggleFavoriteChampion, championMetaMap,
}: ProfileTabProps) {
  const { t } = useTranslation();
  const [internalSubTab, setInternalSubTab] = useState<ProfileSubTab>("overview");
  const [selectedMode, setSelectedMode] = useState<string>(savedModeFilter || "all");
  const [championSearch, setChampionSearch] = useState("");
  const deferredChampionSearch = useDeferredValue(championSearch);
  const [refreshCount, setRefreshCount] = useState(0);
  const [focusMatchRequest, setFocusMatchRequest] = useState<{ gameId: number; seq: number } | null>(null);

  const activeSubTab = controlledSubTab ?? internalSubTab;
  const selectSubTab = useCallback(
    (next: ProfileSubTab) => {
      startTransition(() => {
        if (onSelectSubTabProp) onSelectSubTabProp(next);
        else setInternalSubTab(next);
      });
    },
    [onSelectSubTabProp]
  );

  useEffect(() => {
    if (savedModeFilter) setSelectedMode(savedModeFilter);
  }, [savedModeFilter]);

  const handleSelectMode = useCallback(
    (mode: string) => {
      startTransition(() => {
        setSelectedMode(mode);
        onModeFilterChange?.(mode);
      });
    },
    [onModeFilterChange]
  );

  const displaySummoner = summoner ?? profile?.summoner ?? null;
  const displaySummonerId = displaySummoner?.summonerId ?? null;
  const allMasteries = useMemo(() => resolveAllMasteries(profile), [profile]);

  useEffect(() => {
    setChampionSearch("");
    setFocusMatchRequest(null);
  }, [displaySummonerId]);

  const pagination = useMatchHistoryPagination(profile, displaySummonerId, summoner !== null);
  const resetPagination = pagination.resetPagination;
  const handleRefresh = useCallback(() => {
    resetPagination(); setFocusMatchRequest(null); setRefreshCount((prev) => prev + 1); onRefresh();
  }, [resetPagination, onRefresh]);
  const handleSelectStreakMatch = useCallback((gameId: number) => {
    setFocusMatchRequest((prev) => ({ gameId, seq: (prev?.seq ?? 0) + 1 }));
    selectSubTab("matches");
  }, [selectSubTab]);
  const handleGoToMatches = useCallback(() => selectSubTab("matches"), [selectSubTab]);

  const matchesResetKey = useMemo(() => ({ summonerId: displaySummonerId, profile, refreshCount }), [displaySummonerId, profile, refreshCount]);
  const validMatches = useMemo(() => filterValidMatchList(pagination.matches), [pagination.matches]);
  const availableModes = useMemo(() => computeAvailableModes(validMatches), [validMatches]);
  const activeMode = selectedMode === "all" || availableModes.some((m) => m.key === selectedMode) ? selectedMode : "all";
  const normalizedChampionQuery = useMemo(() => normalizeChampionSearch(deferredChampionSearch), [deferredChampionSearch]);
  const filteredMatches = useMemo(
    () =>
      validMatches.filter((m) => {
        if (activeMode !== "all" && m.game_mode_key !== activeMode) return false;
        return !normalizedChampionQuery || normalizeChampionSearch(m.champion_name).includes(normalizedChampionQuery);
      }),
    [validMatches, activeMode, normalizedChampionQuery]
  );

  const winLossStats = useMemo(() => computeWinLossStats(filteredMatches), [filteredMatches]);
  const highlightedChampion = useMemo(() => computeHighlightedChampion(filteredMatches), [filteredMatches]);
  const subtabMotionClass = useSubviewTransition(activeSubTab, SUBTAB_RANK[activeSubTab], isActive && Boolean(displaySummoner), "horizontal");
  const effectiveProfileUiBlurPx = wallpaperVisible ? profileBlurPercentToPx(profileBlur) : 0;
  const isBlurOff = effectiveProfileUiBlurPx <= 0;
  const viewStyle = useMemo(() => ({ "--profile-ui-blur": `${effectiveProfileUiBlurPx}px` } as CSSProperties), [effectiveProfileUiBlurPx]);

  return (
    <div
      className={`tab-content profile-view ${isActive ? "active-tab" : "inactive-tab"}${isBlurOff ? " profile-blur-off" : ""}`}
      data-tab="profile"
      data-testid="view-profile"
      aria-hidden={!isActive}
      style={viewStyle}
    >
      {!displaySummoner ? (
        <IdleIsland testId="profile-waiting-client" mode="waiting" badge={t("profile.badge")} title={t("profile.waitingTitle")} description={t("profile.waitingDesc")} errorMsg={errorMsg} icon={PROFILE_IDLE_ICON} />
      ) : loading && !profile ? (
        <IdleIsland testId="profile-loading" mode="loading" badge={t("profile.badge")} title={t("profile.loadingTitle")} description={t("profile.loadingDesc")} icon={PROFILE_IDLE_ICON} />
      ) : (
        <div className="profile-layout" data-testid="profile-loaded">
          <ProfileHeroCard
            summoner={summoner}
            displaySummoner={displaySummoner}
            profile={profile}
            loading={loading}
            refreshCooldownUntilMs={refreshCooldownUntilMs}
            refreshCooldownSecs={refreshCooldownSecs}
            onRefresh={handleRefresh}
            activeSubTab={activeSubTab}
            onSelectSubTab={selectSubTab}
            matchesCount={validMatches.length}
            masteriesCount={allMasteries.length}
          />
          <InlineErrorAlert message={errorMsg} testId="profile-inline-error" />

          <div
            id={`profile-subpanel-${activeSubTab}`}
            role="tabpanel"
            aria-labelledby={`profile-subtab-${activeSubTab}`}
            className={`profile-subtab-stage${subtabMotionClass ? ` ${subtabMotionClass}` : ""}`}
            data-testid={`profile-subpanel-${activeSubTab}`}
          >
            {activeSubTab === "overview" && (
              <ProfileOverviewView
                filteredMatches={filteredMatches}
                winLossStats={winLossStats}
                highlightedChampion={highlightedChampion}
                activeMode={activeMode}
                itemMetadata={pagination.itemMetadata}
                runeMetadata={pagination.runeMetadata}
                spellMetadata={pagination.spellMetadata}
                augmentMetadata={pagination.augmentMetadata}
                favoriteChampionIds={favoriteChampionIds}
                onToggleFavoriteChampion={onToggleFavoriteChampion}
                championMetaMap={championMetaMap}
                onGoToMatches={handleGoToMatches}
                onOpenChampionBuild={onOpenChampionBuild}
                onSelectStreakMatch={handleSelectStreakMatch}
              />
            )}
            {activeSubTab === "matches" && (
              <ProfileMatchesCard
                validMatches={validMatches}
                filteredMatches={filteredMatches}
                availableModes={availableModes}
                activeMode={activeMode}
                onSelectMode={handleSelectMode}
                championSearch={championSearch}
                onChampionSearchChange={setChampionSearch}
                focusMatchRequest={focusMatchRequest}
                itemMetadata={pagination.itemMetadata}
                runeMetadata={pagination.runeMetadata}
                spellMetadata={pagination.spellMetadata}
                augmentMetadata={pagination.augmentMetadata}
                isLcuConnected={summoner !== null}
                hasMore={pagination.hasMore}
                canLoadMore={pagination.canLoadMore && !loading}
                isLoadingMore={pagination.isLoadingMore}
                loadMoreError={pagination.loadMoreError}
                onLoadMore={pagination.loadMore}
                onOpenChampionBuild={onOpenChampionBuild}
                resetKey={matchesResetKey}
              />
            )}
            {activeSubTab === "masteries" && (
              <ProfileMasteriesView
                masteries={allMasteries}
                recentMatches={validMatches}
                favoriteChampionIds={favoriteChampionIds}
                onToggleFavoriteChampion={onToggleFavoriteChampion}
                championMetaMap={championMetaMap}
                onSelectChampion={onOpenChampionBuild}
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
});
