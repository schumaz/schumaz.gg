import type { AppLocale, ArenaChampionEntry, ArenaSynergyEntry, ArenaTierListResponse, NavigationStatePatch } from "../../types";
import type { ChampionShortcutTarget } from "../../utils/championRouting";

export interface ArenaFilters {
  patch: string | null;
}

export const DEFAULT_ARENA_FILTERS: ArenaFilters = {
  patch: null,
};

export const VALID_ARENA_TIERS = new Set<string>(["all", "0", "1", "2", "3", "4"]);

export interface UseArenaPersistenceOptions {
  savedFilters?: {
    patch?: string | null;
  };
  onNavigationPatch?: (patch: NavigationStatePatch) => void;
}

/**
 * Extracts validated Arena filters from persisted `UserSettings.ini` NavigationState.
 */
export function extractIniArenaFilters(
  sf: NonNullable<UseArenaPersistenceOptions["savedFilters"]>
): ArenaFilters {
  return {
    patch: sf.patch?.trim() ? sf.patch.trim() : null,
  };
}

/**
 * Normalizes a persisted or selected Arena champion tier filter (`all`, `0`..`4`).
 */
export function normalizeArenaTierFilter(tier?: string | null): string {
  const normalized = tier?.trim() ?? "";
  return VALID_ARENA_TIERS.has(normalized) ? normalized : "all";
}

/**
 * Builds the in-memory tier list cache key scoped by patch, 48h patch protection, and locale.
 */
export function buildArenaCacheKey(
  filters: ArenaFilters,
  protection: boolean,
  locale: AppLocale
): string {
  return `${filters.patch ?? ""}:${protection ? "1" : "0"}:${locale}`;
}

export function synergyToArenaChampionEntry(syn: ArenaSynergyEntry): ArenaChampionEntry {
  return {
    id: syn.champion_id,
    key: syn.key,
    name: syn.name,
    icon_url: syn.icon_url,
    tier: 0,
    rank: 0,
    win_rate: syn.win_rate ?? null,
    first_place_rate: syn.first_place_rate ?? null,
    avg_placement: syn.avg_placement ?? null,
    pick_rate: syn.pick_rate ?? null,
    ban_rate: null,
    play: syn.play ?? null,
  };
}

/**
 * Resolves a champion shortcut into an Arena tier list entry, falling back to a synthetic entry
 * when the Arena tier list has not been fetched yet.
 */
export function resolveArenaShortcutEntry(
  shortcut: ChampionShortcutTarget,
  tierData: ArenaTierListResponse | null
): ArenaChampionEntry {
  const existing = tierData?.champions.find((c) => c.id === shortcut.championId);
  if (existing) return existing;
  return {
    id: shortcut.championId,
    key: String(shortcut.championId),
    name: shortcut.championName.trim() || `#${shortcut.championId}`,
    icon_url: shortcut.championIconUrl || "",
    tier: 4,
    rank: 0,
    win_rate: null,
    first_place_rate: null,
    avg_placement: null,
    pick_rate: null,
    ban_rate: null,
    play: undefined,
  };
}
