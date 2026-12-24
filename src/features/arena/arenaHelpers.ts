import {
  ArenaSortBy,
  compareMetricDesc,
  normalizeChampionTier,
} from "../../components/ui/championTier";
import { normalizeChampionSearch } from "../../utils/championSearch";
import type { ArenaChampionEntry } from "../../types";

export type { ArenaSortBy };

export interface ArenaTierGroup {
  tier: number;
  items: ArenaChampionEntry[];
}

function compareArenaEntries(a: ArenaChampionEntry, b: ArenaChampionEntry): number {
  const aValid = a.rank > 0 ? 0 : 1;
  const bValid = b.rank > 0 ? 0 : 1;
  if (aValid !== bValid) return aValid - bValid;
  if (a.rank !== b.rank) return a.rank - b.rank;

  const aWr = a.win_rate ?? -1;
  const bWr = b.win_rate ?? -1;
  if (aWr !== bWr) return bWr - aWr;

  const aFirst = a.first_place_rate ?? -1;
  const bFirst = b.first_place_rate ?? -1;
  if (aFirst !== bFirst) return bFirst - aFirst;

  const aPr = a.pick_rate ?? -1;
  const bPr = b.pick_rate ?? -1;
  if (aPr !== bPr) return bPr - aPr;

  return a.name.localeCompare(b.name);
}

/**
 * Filters Arena tier list entries by normalized tier and search query.
 */
export function filterArenaChampions(
  entries: ArenaChampionEntry[],
  tierFilter: string,
  search: string,
  favoriteChampionIds?: ReadonlySet<number> | null
): ArenaChampionEntry[] {
  const query = normalizeChampionSearch(search);
  return entries.filter((c) => {
    if (favoriteChampionIds && !favoriteChampionIds.has(c.id)) return false;
    if (tierFilter !== "all" && String(normalizeChampionTier(c.tier)) !== tierFilter) return false;
    if (query && !normalizeChampionSearch(c.name).includes(query)) return false;
    return true;
  });
}

/**
 * Sorts Arena entries by the requested metric descending, breaking ties by canonical rank.
 */
export function sortArenaChampions(
  entries: ArenaChampionEntry[],
  sortBy: ArenaSortBy
): ArenaChampionEntry[] {
  if (sortBy === "default") {
    return [...entries].sort(compareArenaEntries);
  }
  return [...entries].sort((a, b) => {
    const diff = compareMetricDesc(a[sortBy], b[sortBy]);
    if (diff !== 0) return diff;
    return compareArenaEntries(a, b);
  });
}

/**
 * Groups Arena tier list entries by tier (`0` = OP, `1`..`4`) sorted by rank ascending.
 */
export function groupArenaByTier(entries: ArenaChampionEntry[]): ArenaTierGroup[] {
  const tierMap = new Map<number, ArenaChampionEntry[]>();
  for (const item of entries) {
    const normalizedTier = normalizeChampionTier(item.tier);
    const list = tierMap.get(normalizedTier);
    if (list) {
      list.push(item);
    } else {
      tierMap.set(normalizedTier, [item]);
    }
  }

  return Array.from(tierMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([tier, items]) => ({
      tier,
      items: [...items].sort(compareArenaEntries),
    }));
}
