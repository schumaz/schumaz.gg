import {
  AppLocale,
  AramAugmentEntry,
  AramChampionRank,
  AramMode,
  ChampionBuild,
  FlashKeyPreference,
  NavigationStatePatch,
} from "../../types";
import { translate } from "../../i18n";
import type { ChampionShortcutTarget } from "../../utils/championRouting";
import type { AramClassicBuildFilters, AramMayhemPanel } from "./aramHelpers";

export interface UseAramBuildsParams {
  isActive: boolean;
  savedMode: AramMode | null;
  showChooser: boolean;
  selectedMayhemChampion: AramChampionRank | null;
  flashKey: FlashKeyPreference;
  locale: AppLocale;
}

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
 * Normalizes an ARAM champion key for case-insensitive lookup and caching.
 */
export function normalizeAramChampionKey(championKey: string): string {
  return championKey.trim().toLowerCase();
}

/**
 * Builds an in-memory ARAM champion-scoped cache key (augments or Mayhem build) by locale.
 */
export function buildAramChampionCacheKey(championKey: string, locale: AppLocale): string {
  return `${normalizeAramChampionKey(championKey)}:${locale}`;
}

/**
 * Computes the next Classic ARAM detail filter state, or `null` for unsupported filter types.
 */
export function applyAramClassicDetailFilter(
  prev: AramClassicBuildFilters,
  filterType: "position" | "tier" | "region" | "patch",
  value: string
): AramClassicBuildFilters | null {
  if (filterType === "position") return null;
  const trimmed = value.trim();
  if (filterType === "tier") return { ...prev, tier: trimmed || null };
  if (filterType === "region") return { ...prev, region: trimmed || "global" };
  return { ...prev, patch: trimmed || null };
}

/**
 * Formats an ARAM build fetch error into a localized user-facing string.
 */
export function resolveAramBuildErrorMessage(err: unknown, locale: AppLocale): string {
  return typeof err === "string" ? err : translate(locale, "aram.fetchBuildError");
}

/**
 * Returns the build map updated with a Mayhem build, preserving reference identity on cache hit.
 */
export function upsertMayhemBuildMap(
  prev: Record<string, ChampionBuild>,
  normalizedKey: string,
  build: ChampionBuild
): Record<string, ChampionBuild> {
  return prev[normalizedKey] === build ? prev : { ...prev, [normalizedKey]: build };
}

/**
 * Determines which ARAM build view (if any) should refetch immediately after a patch-protection change.
 */
export function resolveAramPatchRefetchTarget(
  activeView: boolean,
  savedMode: AramMode | null,
  mayhemPanel: AramMayhemPanel
): "classic" | "mayhem" | "none" {
  if (!activeView) return "none";
  if (savedMode === "aram") return "classic";
  if (savedMode === "aram_mayhem" && mayhemPanel === "build") return "mayhem";
  return "none";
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
