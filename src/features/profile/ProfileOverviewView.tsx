import { memo, useMemo } from "react";
import type { ChampionMasteryInfo, PlayerProfile, RecentMatchInfo } from "../../types";
import {
  computeArenaAnalytics,
  computeCombatAnalytics,
  computeLaneDistribution,
  computeMatchAverages,
  computeRecentChampionPool,
  type HighlightedChampion,
  type MergedProfileChampionMeta,
  type ProfileChampionTarget,
  type WinLossStats,
} from "./profileHelpers";
import { ProfileOverviewLatestMatchesCard } from "./ProfileOverviewLatestMatchesCard";
import { ProfileOverviewMasteriesCard } from "./ProfileOverviewMasteriesCard";
import { ProfileRecentFormCard } from "./ProfileRecentFormCard";
import { ProfileRecentPoolCard } from "./ProfileRecentPoolCard";

interface ProfileOverviewViewProps {
  profile: PlayerProfile | null;
  allMasteries: ChampionMasteryInfo[];
  filteredMatches: RecentMatchInfo[];
  winLossStats: WinLossStats;
  highlightedChampion: HighlightedChampion | null;
  activeMode?: string;
  favoriteChampionIds?: ReadonlySet<number>;
  onToggleFavoriteChampion?: (championId: number) => void;
  championMetaMap?: ReadonlyMap<number, MergedProfileChampionMeta>;
  onGoToMasteries?: () => void;
  onGoToMatches?: () => void;
  onOpenChampionBuild?: (target: ProfileChampionTarget) => void;
  onSelectStreakMatch?: (gameId: number) => void;
}

export const ProfileOverviewView = memo(function ProfileOverviewView({
  profile,
  allMasteries,
  filteredMatches,
  winLossStats,
  highlightedChampion,
  activeMode,
  favoriteChampionIds,
  onToggleFavoriteChampion,
  championMetaMap,
  onGoToMasteries,
  onGoToMatches,
  onOpenChampionBuild,
  onSelectStreakMatch,
}: ProfileOverviewViewProps) {
  const matchAverages = useMemo(() => computeMatchAverages(filteredMatches), [filteredMatches]);
  const combatAnalytics = useMemo(() => computeCombatAnalytics(filteredMatches), [filteredMatches]);
  const arenaAnalytics = useMemo(() => computeArenaAnalytics(filteredMatches), [filteredMatches]);
  const recentPool = useMemo(() => computeRecentChampionPool(filteredMatches, 3), [filteredMatches]);
  const laneDistribution = useMemo(() => computeLaneDistribution(filteredMatches), [filteredMatches]);

  return (
    <div className="profile-overview-bento" data-testid="profile-overview-bento">
      <ProfileRecentFormCard
        filteredMatches={filteredMatches}
        winLossStats={winLossStats}
        matchAverages={matchAverages}
        combatAnalytics={combatAnalytics}
        arenaAnalytics={arenaAnalytics}
        highlightedChampion={highlightedChampion}
        activeMode={activeMode}
        onOpenChampionBuild={onOpenChampionBuild}
        onSelectStreakMatch={onSelectStreakMatch}
      />

      <ProfileRecentPoolCard
        recentPool={recentPool}
        laneDistribution={laneDistribution}
        activeMode={activeMode}
        favoriteChampionIds={favoriteChampionIds}
        onToggleFavoriteChampion={onToggleFavoriteChampion}
        championMetaMap={championMetaMap}
        onOpenChampionBuild={onOpenChampionBuild}
      />

      <ProfileOverviewMasteriesCard
        profile={profile}
        allMasteries={allMasteries}
        favoriteChampionIds={favoriteChampionIds}
        onToggleFavoriteChampion={onToggleFavoriteChampion}
        championMetaMap={championMetaMap}
        onGoToMasteries={onGoToMasteries}
        onOpenChampionBuild={onOpenChampionBuild}
      />

      <ProfileOverviewLatestMatchesCard
        recentMatches={filteredMatches}
        onGoToMatches={onGoToMatches}
        onSelectMatch={onSelectStreakMatch}
      />
    </div>
  );
});
