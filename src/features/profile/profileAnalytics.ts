import { normalizeChampionTier } from "../../components/ui/championTier";
import type {
  AramChampionRank, AramMode, ArenaTierListResponse, ProfileChampionMeta,
  RankedLane, RankedTierListResponse, RecentMatchInfo,
} from "../../types";

const NO_VISION_MODES = new Set(["arena", "aram", "aram_mayhem"]);
const LANE_ORDER: readonly RankedLane[] = ["top", "jungle", "mid", "adc", "support"];
const VALID_LANES = new Set<string>(LANE_ORDER);

export interface MultikillTotals { double: number; triple: number; quadra: number; penta: number; total: number; }
export interface MatchStreak { kind: "win" | "loss"; count: number; }

export interface CombatAnalytics {
  countedGames: number; avgDamagePerMin: number | null; avgGoldPerMin: number | null;
  avgVisionPerMin: number | null; multikills: MultikillTotals; currentStreak: MatchStreak | null;
}
export interface ArenaAnalytics {
  games: number; avgPlacement: number; top4Count: number; top4Rate: number;
  firstPlaceCount: number; firstPlaceRate: number;
}
export interface RecentPoolEntry {
  championId: number; championName: string; championIconUrl: string;
  games: number; wins: number; losses: number; winRate: number;
  avgKills: number; avgDeaths: number; avgAssists: number;
  kdaRatio: number | null; avgCsPerMin: number | null; primaryGameModeKey: string;
}
export interface LaneDistributionEntry {
  lane: RankedLane; games: number; wins: number; winRate: number; sharePercent: number;
}
export interface MergedProfileChampionMeta {
  championId: number; isFavorite: boolean;
  rankedTier: number | null; rankedRank: number | null; rankedLane: RankedLane | null;
  arenaTier: number | null; arenaRank: number | null;
  aramTier: number | null; aramMayhemTier: number | null;
  bestTier: number | null; isInMeta: boolean;
}

export interface ProfileMetaMergeInput {
  ramMetaSummary?: readonly ProfileChampionMeta[] | null;
  rankedTierData?: RankedTierListResponse | null;
  arenaTierData?: ArenaTierListResponse | null;
  aramTierLists?: Partial<Record<AramMode, readonly AramChampionRank[]>> | null;
  favoriteChampionIds?: ReadonlySet<number> | readonly number[] | null;
}

function isBetterTierRank(curTier: number | null, curRank: number | null, tier: number, rank: number | null): boolean {
  if (curTier === null || tier < curTier) return true;
  if (tier > curTier) return false;
  return (rank ?? Number.MAX_SAFE_INTEGER) < (curRank ?? Number.MAX_SAFE_INTEGER);
}

function createEmptyMeta(championId: number): MergedProfileChampionMeta {
  return {
    championId, isFavorite: false, rankedTier: null, rankedRank: null, rankedLane: null,
    arenaTier: null, arenaRank: null, aramTier: null, aramMayhemTier: null, bestTier: null, isInMeta: false,
  };
}

export function computeCombatAnalytics(filteredMatches: readonly RecentMatchInfo[]): CombatAnalytics {
  const counted = filteredMatches.filter((m) => !m.remake);
  const multikills: MultikillTotals = { double: 0, triple: 0, quadra: 0, penta: 0, total: 0 };
  if (counted.length === 0) {
    return { countedGames: 0, avgDamagePerMin: null, avgGoldPerMin: null, avgVisionPerMin: null, multikills, currentStreak: null };
  }
  let dmgSum = 0; let goldSum = 0; let durCount = 0; let visSum = 0; let visCount = 0;
  for (const m of counted) {
    multikills.double += Math.max(0, m.double_kills);
    multikills.triple += Math.max(0, m.triple_kills);
    multikills.quadra += Math.max(0, m.quadra_kills);
    multikills.penta += Math.max(0, m.penta_kills);
    if (m.game_duration_secs > 0) {
      const mins = Math.max(1, m.game_duration_secs / 60);
      dmgSum += m.total_damage_dealt_to_champions / mins;
      goldSum += m.gold_earned / mins;
      durCount += 1;
      if (!NO_VISION_MODES.has(m.game_mode_key)) { visSum += m.vision_score / mins; visCount += 1; }
    }
  }
  multikills.total = multikills.double + multikills.triple + multikills.quadra + multikills.penta;

  const firstWin = counted[0].win;
  let streakCount = 0;
  for (const m of counted) {
    if (m.win !== firstWin) break;
    streakCount += 1;
  }
  return {
    countedGames: counted.length,
    avgDamagePerMin: durCount > 0 ? dmgSum / durCount : null,
    avgGoldPerMin: durCount > 0 ? goldSum / durCount : null,
    avgVisionPerMin: visCount > 0 ? visSum / visCount : null,
    multikills,
    currentStreak: { kind: firstWin ? "win" : "loss", count: streakCount },
  };
}

export function computeArenaAnalytics(filteredMatches: readonly RecentMatchInfo[]): ArenaAnalytics | null {
  let games = 0; let placementSum = 0; let top4Count = 0; let firstPlaceCount = 0;
  for (const m of filteredMatches) {
    if (m.remake || m.game_mode_key !== "arena") continue;
    const p = m.arena_placement;
    if (typeof p !== "number" || p < 1 || p > 8) continue;
    games += 1;
    placementSum += p;
    if (p <= 4) top4Count += 1;
    if (p === 1) firstPlaceCount += 1;
  }
  if (games === 0) return null;
  return {
    games, avgPlacement: placementSum / games, top4Count,
    top4Rate: Math.round((top4Count / games) * 100),
    firstPlaceCount, firstPlaceRate: Math.round((firstPlaceCount / games) * 100),
  };
}

export function computeRecentChampionPool(filteredMatches: readonly RecentMatchInfo[], limit = 5): RecentPoolEntry[] {
  const buckets = new Map<number, {
    championId: number; championName: string; championIconUrl: string;
    games: number; wins: number; kills: number; deaths: number; assists: number;
    csPerMinSum: number; csGames: number; modeCounts: Map<string, number>;
  }>();
  for (const m of filteredMatches) {
    if (m.remake || m.champion_id <= 0) continue;
    let b = buckets.get(m.champion_id);
    if (!b) {
      b = { championId: m.champion_id, championName: m.champion_name, championIconUrl: m.champion_icon_url, games: 0, wins: 0, kills: 0, deaths: 0, assists: 0, csPerMinSum: 0, csGames: 0, modeCounts: new Map() };
      buckets.set(m.champion_id, b);
    }
    b.games += 1; if (m.win) b.wins += 1;
    b.kills += m.kills; b.deaths += m.deaths; b.assists += m.assists;
    if (!b.championIconUrl && m.champion_icon_url) b.championIconUrl = m.champion_icon_url;
    if (m.game_mode_key !== "arena" && m.game_duration_secs > 0) {
      b.csPerMinSum += m.cs / Math.max(1, m.game_duration_secs / 60);
      b.csGames += 1;
    }
    b.modeCounts.set(m.game_mode_key, (b.modeCounts.get(m.game_mode_key) ?? 0) + 1);
  }
  return Array.from(buckets.values())
    .map((b): RecentPoolEntry => {
      let primaryGameModeKey = "ranked_solo"; let bestCount = -1;
      for (const [k, count] of b.modeCounts) { if (count > bestCount) { bestCount = count; primaryGameModeKey = k; } }
      return {
        championId: b.championId, championName: b.championName, championIconUrl: b.championIconUrl,
        games: b.games, wins: b.wins, losses: b.games - b.wins, winRate: Math.round((b.wins / b.games) * 100),
        avgKills: b.kills / b.games, avgDeaths: b.deaths / b.games, avgAssists: b.assists / b.games,
        kdaRatio: b.deaths === 0 ? null : (b.kills + b.assists) / b.deaths,
        avgCsPerMin: b.csGames > 0 ? b.csPerMinSum / b.csGames : null, primaryGameModeKey,
      };
    })
    .sort((a, b) => {
      if (b.games !== a.games) return b.games - a.games;
      if (b.winRate !== a.winRate) return b.winRate - a.winRate;
      const diffKda = (b.kdaRatio ?? Number.POSITIVE_INFINITY) - (a.kdaRatio ?? Number.POSITIVE_INFINITY);
      return diffKda !== 0 ? diffKda : (b.avgKills + b.avgAssists) - (a.avgKills + a.avgAssists) || a.championId - b.championId;
    })
    .slice(0, Math.max(0, limit));
}

export function computeLaneDistribution(filteredMatches: readonly RecentMatchInfo[]): LaneDistributionEntry[] {
  const byLane = new Map<RankedLane, { games: number; wins: number }>();
  let total = 0;
  for (const m of filteredMatches) {
    if (m.remake || NO_VISION_MODES.has(m.game_mode_key)) continue;
    const norm = (m.lane ?? "").trim().toLowerCase();
    if (!VALID_LANES.has(norm)) continue;
    const lane = norm as RankedLane;
    const cur = byLane.get(lane) ?? { games: 0, wins: 0 };
    cur.games += 1; if (m.win) cur.wins += 1;
    byLane.set(lane, cur); total += 1;
  }
  if (total === 0) return [];
  return Array.from(byLane.entries())
    .map(([lane, s]) => ({ lane, games: s.games, wins: s.wins, winRate: Math.round((s.wins / s.games) * 100), sharePercent: Math.round((s.games / total) * 100) }))
    .sort((a, b) => b.games - a.games || LANE_ORDER.indexOf(a.lane) - LANE_ORDER.indexOf(b.lane));
}

export function mergeProfileChampionMeta(input: ProfileMetaMergeInput): Map<number, MergedProfileChampionMeta> {
  const map = new Map<number, MergedProfileChampionMeta>();
  const ensure = (id: number) => {
    let e = map.get(id);
    if (!e) { e = createEmptyMeta(id); map.set(id, e); }
    return e;
  };
  for (const item of input.ramMetaSummary ?? []) {
    if (item.champion_id <= 0) continue;
    const e = ensure(item.champion_id);
    if (item.ranked_tier != null) { e.rankedTier = normalizeChampionTier(item.ranked_tier); e.rankedRank = item.ranked_rank ?? null; e.rankedLane = item.ranked_lane ?? null; }
    if (item.arena_tier != null) { e.arenaTier = normalizeChampionTier(item.arena_tier); e.arenaRank = item.arena_rank ?? null; }
    if (item.aram_tier != null) e.aramTier = normalizeChampionTier(item.aram_tier);
    if (item.aram_mayhem_tier != null) e.aramMayhemTier = normalizeChampionTier(item.aram_mayhem_tier);
  }
  if (input.rankedTierData?.champions?.length) {
    const best = new Map<number, { tier: number; rank: number | null; lane: RankedLane }>();
    for (const c of input.rankedTierData.champions) {
      if (c.id <= 0) continue;
      const tier = normalizeChampionTier(c.tier); const rank = c.rank > 0 ? c.rank : null;
      const cur = best.get(c.id);
      if (!cur || isBetterTierRank(cur.tier, cur.rank, tier, rank)) best.set(c.id, { tier, rank, lane: c.lane });
    }
    for (const [id, r] of best) { const e = ensure(id); e.rankedTier = r.tier; e.rankedRank = r.rank; e.rankedLane = r.lane; }
  }
  for (const c of input.arenaTierData?.champions ?? []) {
    if (c.id > 0) { const e = ensure(c.id); e.arenaTier = normalizeChampionTier(c.tier); e.arenaRank = c.rank > 0 ? c.rank : null; }
  }
  for (const c of input.aramTierLists?.aram ?? []) { if (c.id > 0) ensure(c.id).aramTier = normalizeChampionTier(c.tier); }
  for (const c of input.aramTierLists?.aram_mayhem ?? []) { if (c.id > 0) ensure(c.id).aramMayhemTier = normalizeChampionTier(c.tier); }
  for (const id of input.favoriteChampionIds ?? []) { if (id > 0) ensure(id).isFavorite = true; }
  for (const e of map.values()) {
    const tiers = [e.rankedTier, e.arenaTier, e.aramTier, e.aramMayhemTier].filter((v): v is number => v !== null);
    e.bestTier = tiers.length > 0 ? Math.min(...tiers) : null;
    e.isInMeta = e.bestTier !== null && e.bestTier <= 1;
  }
  return map;
}

export function resolveChampionMetaTierForMode(meta: MergedProfileChampionMeta | undefined, modeKey?: string): number | null {
  if (!meta) return null;
  if (modeKey === "arena") return meta.arenaTier;
  if (modeKey === "aram") return meta.aramTier;
  if (modeKey === "aram_mayhem") return meta.aramMayhemTier ?? meta.aramTier;
  if (modeKey && modeKey !== "all") return meta.rankedTier;
  return meta.rankedTier ?? meta.bestTier;
}
