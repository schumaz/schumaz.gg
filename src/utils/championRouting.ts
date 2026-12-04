import type { AramMode } from "../types";

export interface ChampionShortcutTarget {
  championId: number;
  championName: string;
  championIconUrl: string;
}

export type ChampionShortcutDestination =
  | { tab: "arena" }
  | { tab: "aram"; aramMode: AramMode }
  | { tab: "ranked" };

/**
 * Maps a match `game_mode_key` to the corresponding consultation tab (and ARAM submode).
 */
export function resolveChampionShortcutDestination(
  gameModeKey?: string | null
): ChampionShortcutDestination {
  const normalized = gameModeKey?.trim().toLowerCase() ?? "";
  if (normalized === "arena") {
    return { tab: "arena" };
  }
  if (normalized === "aram_mayhem" || normalized === "mayhem") {
    return { tab: "aram", aramMode: "aram_mayhem" };
  }
  if (normalized === "aram") {
    return { tab: "aram", aramMode: "aram" };
  }
  return { tab: "ranked" };
}
