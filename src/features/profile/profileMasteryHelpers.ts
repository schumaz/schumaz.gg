import { AppLocale, ChampionMasteryInfo, PlayerProfile } from "../../types";
import { normalizeChampionSearch } from "../../utils/championSearch";
import type { MergedProfileChampionMeta } from "./profileAnalytics";

export type MasterySortKey = "points" | "level" | "recent" | "name" | "meta";
export type MasteryQuickFilter = "all" | "favorites" | "meta" | "recent";

export interface MasterySummaryStats {
  totalLevel: number;
  totalPoints: number;
  championCount: number;
}

export interface MasteryFilterSortOptions {
  quickFilter?: MasteryQuickFilter;
  favoriteChampionIds?: ReadonlySet<number>;
  championMetaMap?: ReadonlyMap<number, MergedProfileChampionMeta>;
  recentChampionIds?: ReadonlySet<number>;
}

const collatorCache = new Map<string, Intl.Collator>();

function getCollator(locale: AppLocale): Intl.Collator {
  const tag = locale === "pt_BR" ? "pt-BR" : "en-US";
  let collator = collatorCache.get(tag);
  if (!collator) {
    collator = new Intl.Collator(tag);
    collatorCache.set(tag, collator);
  }
  return collator;
}

export function resolveAllMasteries(profile: PlayerProfile | null): ChampionMasteryInfo[] {
  if (!profile) return [];
  if (profile.all_masteries && profile.all_masteries.length > 0) {
    return profile.all_masteries;
  }
  return profile.top_masteries ?? [];
}

export function computeMasterySummary(masteries: ChampionMasteryInfo[]): MasterySummaryStats {
  let totalLevel = 0;
  let totalPoints = 0;
  for (const m of masteries) {
    totalLevel += m.champion_level;
    totalPoints += m.champion_points;
  }
  return { totalLevel, totalPoints, championCount: masteries.length };
}

export function filterAndSortMasteries(
  masteries: ChampionMasteryInfo[],
  query: string,
  sortBy: MasterySortKey,
  locale: AppLocale,
  options?: MasteryFilterSortOptions
): ChampionMasteryInfo[] {
  const normalizedQuery = normalizeChampionSearch(query);
  const quickFilter = options?.quickFilter ?? "all";
  const favs = options?.favoriteChampionIds;
  const metaMap = options?.championMetaMap;
  const recentIds = options?.recentChampionIds;

  const filtered = masteries.filter((m) => {
    if (normalizedQuery && !normalizeChampionSearch(m.champion_name).includes(normalizedQuery)) {
      return false;
    }
    if (quickFilter === "favorites") {
      return Boolean(favs?.has(m.champion_id));
    }
    if (quickFilter === "meta") {
      return Boolean(metaMap?.get(m.champion_id)?.isInMeta);
    }
    if (quickFilter === "recent") {
      return Boolean(recentIds?.has(m.champion_id));
    }
    return true;
  });

  const collator = getCollator(locale);
  const byName = (a: ChampionMasteryInfo, b: ChampionMasteryInfo) =>
    collator.compare(a.champion_name, b.champion_name);
  const getMetaTier = (id: number) => metaMap?.get(id)?.bestTier ?? 99;

  return filtered.sort((a, b) => {
    if (sortBy === "level") {
      return (
        b.champion_level - a.champion_level ||
        b.champion_points - a.champion_points ||
        byName(a, b)
      );
    }
    if (sortBy === "recent") {
      return (
        (b.last_play_time_ms ?? 0) - (a.last_play_time_ms ?? 0) ||
        b.champion_points - a.champion_points ||
        byName(a, b)
      );
    }
    if (sortBy === "name") {
      return byName(a, b) || b.champion_points - a.champion_points;
    }
    if (sortBy === "meta") {
      return (
        getMetaTier(a.champion_id) - getMetaTier(b.champion_id) ||
        b.champion_points - a.champion_points ||
        byName(a, b)
      );
    }
    return (
      b.champion_points - a.champion_points ||
      b.champion_level - a.champion_level ||
      byName(a, b)
    );
  });
}

export function computeMasteryProgressPercent(mastery: ChampionMasteryInfo): number | null {
  const untilNext = mastery.champion_points_until_next_level ?? 0;
  const sinceLast = mastery.champion_points_since_last_level ?? 0;
  if (untilNext <= 0) return null;
  const span = sinceLast + untilNext;
  if (span <= 0) return 0;
  return Math.min(100, Math.max(0, Math.round((sinceLast / span) * 100)));
}
