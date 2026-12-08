import {
  AppLocale,
  AramAugmentEntry,
  AramChampionRank,
  AramMode,
  NavigationStatePatch,
} from "../../types";
import type { ChampionShortcutTarget } from "../../utils/championRouting";

export interface UseAramPersistenceOptions {
  iniBacked?: boolean;
  savedAramMode?: AramMode | null;
  savedLastChampion?: string | null;
  onNavigationPatch?: (patch: NavigationStatePatch) => void;
}

/**
 * Builds the in-memory ARAM tier list cache key scoped by mode and locale.
 */
export function buildAramTierCacheKey(mode: AramMode, locale: AppLocale): string {
  return `${mode}:${locale}`;
}

/**
 * Builds an in-memory ARAM champion-scoped cache key (augments or Mayhem build) by locale.
 */
export function buildAramChampionCacheKey(championKey: string, locale: AppLocale): string {
  return `${championKey.trim().toLowerCase()}:${locale}`;
}

/**
 * Returns `true` when ARAM Mayhem augments include at least one S/A/B tier entry (`tier < 3`).
 */
export function hasTopTierAugments(list: AramAugmentEntry[]): boolean {
  return list.some((entry) => entry.tier < 3);
}

/**
 * Resolves a champion shortcut into an ARAM tier list entry, falling back to a synthetic entry
 * when the ARAM tier list has not been fetched yet.
 */
export function resolveAramShortcutEntry(
  shortcut: ChampionShortcutTarget,
  list: AramChampionRank[] | undefined
): AramChampionRank {
  const existing = list?.find((c) => c.id === shortcut.championId);
  if (existing) return existing;
  return {
    id: shortcut.championId,
    key: String(shortcut.championId),
    name: shortcut.championName.trim() || `#${shortcut.championId}`,
    icon_url: shortcut.championIconUrl || "",
    tier: 4,
    rank: 0,
    win_rate: null,
    pick_rate: null,
  };
}
