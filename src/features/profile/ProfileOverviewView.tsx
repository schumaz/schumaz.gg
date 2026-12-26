import { memo, useMemo } from "react";
import type { RecentMatchInfo } from "../../types";
import type {
  AugmentMetadataMap,
  ItemMetadataMap,
  RuneMetadataMap,
  SpellMetadataMap,
} from "../../components/ui";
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
import { ProfileRecentFormCard } from "./ProfileRecentFormCard";
import { ProfileRecentPoolCard } from "./ProfileRecentPoolCard";

interface ProfileOverviewViewProps {
  filteredMatches: RecentMatchInfo[];
  winLossStats: WinLossStats;
  highlightedChampion: HighlightedChampion | null;
  activeMode?: string;
  itemMetadata?: ItemMetadataMap;
  runeMetadata?: RuneMetadataMap;
  spellMetadata?: SpellMetadataMap;
  augmentMetadata?: AugmentMetadataMap;
  favoriteChampionIds?: ReadonlySet<number>;
  onToggleFavoriteChampion?: (championId: number) => void;
  championMetaMap?: ReadonlyMap<number, MergedProfileChampionMeta>;
  onGoToMatches?: () => void;
  onOpenChampionBuild?: (target: ProfileChampionTarget) => void;
  onSelectStreakMatch?: (gameId: number) => void;
}

export const ProfileOverviewView = memo(function ProfileOverviewView({
  filteredMatches,
  winLossStats,
  highlightedChampion,
  activeMode,
  itemMetadata,
  runeMetadata,
  spellMetadata,
  augmentMetadata,
  favoriteChampionIds,
  onToggleFavoriteChampion,
  championMetaMap,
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

      <ProfileOverviewLatestMatchesCard
        recentMatches={filteredMatches}
        itemMetadata={itemMetadata}
        runeMetadata={runeMetadata}
        spellMetadata={spellMetadata}
        augmentMetadata={augmentMetadata}
        onGoToMatches={onGoToMatches}
        onSelectMatch={onSelectStreakMatch}
      />
    </div>
  );
});
