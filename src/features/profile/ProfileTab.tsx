import { Suspense, memo, startTransition, useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "../../i18n";
import { PlayerProfile, SummonerInfo } from "../../types";
import { normalizeChampionSearch } from "../../utils/championSearch";
import { FrozenTab } from "../../components/ui/FrozenTab";
import { InlineErrorAlert } from "../../components/ui/InlineErrorAlert";
import { IdleIsland } from "../champ-select/IdleState";
import {
  computeAvailableModes, computeHighlightedChampion, computeWinLossStats,
  filterValidMatchList, type MergedProfileChampionMeta, type ProfileChampionTarget, resolveAllMasteries,
} from "./profileHelpers";
import { ProfileHeroCard, type ProfileSubTab } from "./ProfileHeroCard";
import { ProfileOverviewView } from "./ProfileOverviewView";
import { ProfileMatchesCard, ProfileMasteriesView, prefetchProfileSubTab, scheduleProfileSubTabsWarmup } from "./profileSubTabs";
import { useMatchHistoryPagination } from "./useMatchHistoryPagination";

interface ProfileTabProps {
  summoner: SummonerInfo | null;
  profile: PlayerProfile | null;
  loading: boolean;
  errorMsg: string | null;
  onRefresh: () => void;
  refreshCooldownUntilMs?: number;
  refreshCooldownSecs?: number;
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

const PROFILE_IDLE_ICON = (
  <svg viewBox="0 0 24 24" width="42" height="42" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
    <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
    <circle cx="12" cy="7" r="4" />
  </svg>
);

function ProfileSubPanel({ id, active, children }: { id: ProfileSubTab; active: boolean; children: ReactNode }) {
  return (
    <FrozenTab isActive={active}>
      <div
        id={`profile-subpanel-${id}`}
        role="tabpanel"
        aria-labelledby={`profile-subtab-${id}`}
        className="profile-subtab-stage"
        data-testid={`profile-subpanel-${id}`}
        hidden={!active}
        aria-hidden={!active || undefined}
      >
        {children}
      </div>
    </FrozenTab>
  );
}

export const ProfileTab = memo(function ProfileTab({
  summoner, profile, loading, errorMsg, onRefresh, refreshCooldownUntilMs, refreshCooldownSecs,
  isActive = true,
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
      if (onSelectSubTabProp) onSelectSubTabProp(next);
      else setInternalSubTab(next);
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
  const visitedSubTabsRef = useRef<Set<ProfileSubTab> | null>(null);
  const [warmedSubTabs, setWarmedSubTabs] = useState<ReadonlySet<ProfileSubTab>>(() => new Set());
  const prevSummonerIdRef = useRef(displaySummonerId);
  if (visitedSubTabsRef.current === null) visitedSubTabsRef.current = new Set([activeSubTab]);

  useLayoutEffect(() => {
    if (prevSummonerIdRef.current !== displaySummonerId) {
      prevSummonerIdRef.current = displaySummonerId;
      visitedSubTabsRef.current = new Set([activeSubTab]);
      setWarmedSubTabs(new Set());
    } else {
      visitedSubTabsRef.current?.add(activeSubTab);
    }
    if (typeof document !== "undefined") {
      const activeEl = document.activeElement;
      if (activeEl instanceof HTMLElement && activeEl.closest(".profile-subtab-stage[hidden]")) activeEl.blur();
    }
  }, [activeSubTab, displaySummonerId]);

  const handleWarmSubTab = useCallback((tab: ProfileSubTab) => {
    if (visitedSubTabsRef.current?.has(tab)) return;
    startTransition(() => {
      setWarmedSubTabs((prev) => {
        if (prev.has(tab)) return prev;
        const next = new Set(prev);
        next.add(tab);
        return next;
      });
    });
  }, []);

  const hasProfile = profile !== null;
  useEffect(
    () =>
      scheduleProfileSubTabsWarmup({
        enabled: isActive && displaySummonerId !== null && hasProfile && !loading,
        onWarmTab: handleWarmSubTab,
      }),
    [isActive, displaySummonerId, hasProfile, loading, handleWarmSubTab]
  );

  const sameSummoner = prevSummonerIdRef.current === displaySummonerId;
  const isSubTabVisited = (tab: ProfileSubTab): boolean =>
    tab === activeSubTab ||
    (sameSummoner && (Boolean(visitedSubTabsRef.current?.has(tab)) || warmedSubTabs.has(tab)));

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

  return (
    <div
      className={`tab-content profile-view ${isActive ? "active-tab" : "inactive-tab"}`}
      data-tab="profile"
      data-testid="view-profile"
      aria-hidden={!isActive}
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
            onPrefetchSubTab={prefetchProfileSubTab}
            matchesCount={validMatches.length}
            masteriesCount={allMasteries.length}
          />
          <InlineErrorAlert message={errorMsg} testId="profile-inline-error" />

          <div className="profile-subtab-viewport">
            {isSubTabVisited("overview") && (
              <ProfileSubPanel id="overview" active={activeSubTab === "overview"}>
                <ProfileOverviewView
                  filteredMatches={filteredMatches} winLossStats={winLossStats} highlightedChampion={highlightedChampion} activeMode={activeMode}
                  itemMetadata={pagination.itemMetadata} runeMetadata={pagination.runeMetadata} spellMetadata={pagination.spellMetadata} augmentMetadata={pagination.augmentMetadata}
                  favoriteChampionIds={favoriteChampionIds} onToggleFavoriteChampion={onToggleFavoriteChampion} championMetaMap={championMetaMap}
                  onGoToMatches={handleGoToMatches} onOpenChampionBuild={onOpenChampionBuild} onSelectStreakMatch={handleSelectStreakMatch}
                />
              </ProfileSubPanel>
            )}
            {isSubTabVisited("matches") && (
              <ProfileSubPanel id="matches" active={activeSubTab === "matches"}>
                <Suspense fallback={null}><ProfileMatchesCard
                  validMatches={validMatches} filteredMatches={filteredMatches} winLossStats={winLossStats} availableModes={availableModes} activeMode={activeMode} onSelectMode={handleSelectMode}
                  championSearch={championSearch} deferredChampionSearch={deferredChampionSearch} onChampionSearchChange={setChampionSearch} focusMatchRequest={focusMatchRequest}
                  itemMetadata={pagination.itemMetadata} runeMetadata={pagination.runeMetadata} spellMetadata={pagination.spellMetadata} augmentMetadata={pagination.augmentMetadata}
                  isLcuConnected={summoner !== null} hasMore={pagination.hasMore} canLoadMore={pagination.canLoadMore && !loading}
                  isLoadingMore={pagination.isLoadingMore} loadMoreError={pagination.loadMoreError} onLoadMore={pagination.loadMore}
                  onOpenChampionBuild={onOpenChampionBuild} resetKey={matchesResetKey}
                /></Suspense>
              </ProfileSubPanel>
            )}
            {isSubTabVisited("masteries") && (
              <ProfileSubPanel id="masteries" active={activeSubTab === "masteries"}>
                <Suspense fallback={null}><ProfileMasteriesView
                  key={displaySummonerId ?? "none"}
                  masteries={allMasteries} recentMatches={validMatches}
                  favoriteChampionIds={favoriteChampionIds} onToggleFavoriteChampion={onToggleFavoriteChampion}
                  championMetaMap={championMetaMap} onSelectChampion={onOpenChampionBuild}
                /></Suspense>
              </ProfileSubPanel>
            )}
          </div>
        </div>
      )}
    </div>
  );
});
