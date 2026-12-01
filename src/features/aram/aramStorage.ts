import { AppLocale, AramMode, NavigationStatePatch } from "../../types";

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
