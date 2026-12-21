import {
  AppSettings,
  NavigationState,
  NavigationStatePatch,
} from "../../types";

export const DEFAULT_PROFILE_BLUR = 10;
export const MAX_PROFILE_BLUR_PX = 32;

export interface PreferencesSeqState {
  closeToTray: number;
  navigation: number;
  locale: number;
  preferences: number;
  patchProtection: number;
}

export function createPreferencesSeqState(): PreferencesSeqState {
  return { closeToTray: 0, navigation: 0, locale: 0, preferences: 0, patchProtection: 0 };
}

export function invalidatePreferencesSeqState(seq: PreferencesSeqState): void {
  seq.closeToTray += 1;
  seq.navigation += 1;
  seq.locale += 1;
  seq.preferences += 1;
  seq.patchProtection += 1;
}

export const DEFAULT_NAVIGATION_STATE: NavigationState = {
  savedAramMode: null,
  profileMatchModeFilter: "all",
  aramMayhemLastChampion: null,
  rankedFilterRegion: "global",
  rankedFilterTier: "emerald_plus",
  rankedFilterLane: "all",
  rankedFilterPatch: null,
  rankedChampionTierFilter: "all",
  arenaFilterPatch: null,
  arenaChampionTierFilter: "all",
  lastSummonerId: null,
};

export function isValidAppSettings(value: unknown): value is AppSettings {
  if (!value || typeof value !== "object") {
    return false;
  }
  const candidate = value as Partial<AppSettings>;
  return Boolean(
    candidate.general &&
      typeof candidate.general === "object" &&
      candidate.automation &&
      typeof candidate.automation === "object" &&
      candidate.profileAppearance &&
      typeof candidate.profileAppearance === "object" &&
      candidate.graphics &&
      typeof candidate.graphics === "object" &&
      candidate.navigation &&
      typeof candidate.navigation === "object"
  );
}

export function clampProfileBlur(val: number): number {
  if (!Number.isFinite(val)) return DEFAULT_PROFILE_BLUR;
  return Math.min(100, Math.max(0, Math.round(val)));
}

export function profileBlurPercentToPx(percent: number): number {
  const clamped = clampProfileBlur(percent);
  return Math.round((clamped / 100) * MAX_PROFILE_BLUR_PX * 10) / 10;
}

export function mergeNavigationState(
  prev: NavigationState | null,
  patch: NavigationStatePatch
): NavigationState {
  const base: NavigationState = prev ?? DEFAULT_NAVIGATION_STATE;

  return {
    savedAramMode:
      patch.savedAramMode !== undefined ? patch.savedAramMode : base.savedAramMode ?? null,
    profileMatchModeFilter:
      patch.profileMatchModeFilter !== undefined && patch.profileMatchModeFilter !== null
        ? patch.profileMatchModeFilter
        : base.profileMatchModeFilter,
    aramMayhemLastChampion:
      patch.aramMayhemLastChampion !== undefined
        ? patch.aramMayhemLastChampion === ""
          ? null
          : patch.aramMayhemLastChampion
        : base.aramMayhemLastChampion ?? null,
    rankedFilterRegion:
      patch.rankedFilterRegion !== undefined && patch.rankedFilterRegion !== null
        ? patch.rankedFilterRegion
        : base.rankedFilterRegion,
    rankedFilterTier:
      patch.rankedFilterTier !== undefined && patch.rankedFilterTier !== null
        ? patch.rankedFilterTier
        : base.rankedFilterTier,
    rankedFilterLane:
      patch.rankedFilterLane !== undefined && patch.rankedFilterLane !== null
        ? patch.rankedFilterLane
        : base.rankedFilterLane,
    rankedFilterPatch:
      patch.rankedFilterPatch !== undefined
        ? patch.rankedFilterPatch === ""
          ? null
          : patch.rankedFilterPatch
        : base.rankedFilterPatch ?? null,
    rankedChampionTierFilter:
      patch.rankedChampionTierFilter !== undefined && patch.rankedChampionTierFilter !== null
        ? patch.rankedChampionTierFilter
        : base.rankedChampionTierFilter,
    arenaFilterPatch:
      patch.arenaFilterPatch !== undefined
        ? patch.arenaFilterPatch === ""
          ? null
          : patch.arenaFilterPatch
        : base.arenaFilterPatch ?? null,
    arenaChampionTierFilter:
      patch.arenaChampionTierFilter !== undefined && patch.arenaChampionTierFilter !== null
        ? patch.arenaChampionTierFilter
        : base.arenaChampionTierFilter,
    lastSummonerId:
      patch.lastSummonerId !== undefined ? patch.lastSummonerId : base.lastSummonerId ?? null,
  };
}
