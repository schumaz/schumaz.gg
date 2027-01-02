import { useEffect, useMemo, useRef, useState } from "react";
import type {
  AppLocale,
  AramChampionRank,
  AramMode,
  ArenaTierListResponse,
  ProfileChampionMeta,
  RankedTierListResponse,
} from "../../types";
import { profileIpc } from "../../services/ipc";
import { mergeProfileChampionMeta, type MergedProfileChampionMeta } from "./profileAnalytics";

function buildProfileMetaFingerprint(list: readonly ProfileChampionMeta[]): string {
  if (list.length === 0) return "";
  const parts = new Array<string>(list.length);
  for (let i = 0; i < list.length; i += 1) {
    const item = list[i];
    parts[i] = `${item.champion_id}:${item.ranked_tier ?? ""}:${item.ranked_rank ?? ""}:${item.ranked_lane ?? ""}:${item.arena_tier ?? ""}:${item.arena_rank ?? ""}:${item.aram_tier ?? ""}:${item.aram_mayhem_tier ?? ""}`;
  }
  parts.sort();
  return parts.join("|");
}

/**
 * Loads the backend pure-RAM meta summary on Profile activation (zero network I/O)
 * and merges it with any live Ranked/Arena/ARAM tier lists.
 * Returns the last stable Map reference while the Profile tab is inactive.
 */
export function useProfileMetaSummary(
  isProfileActive: boolean,
  locale: AppLocale,
  rankedTierData: RankedTierListResponse | null,
  arenaTierData: ArenaTierListResponse | null,
  aramTierLists: Partial<Record<AramMode, AramChampionRank[]>>
): ReadonlyMap<number, MergedProfileChampionMeta> {
  const [ramMetaSummary, setRamMetaSummary] = useState<ProfileChampionMeta[]>([]);
  const lastFingerprintRef = useRef<string>("");
  const lastMapRef = useRef<ReadonlyMap<number, MergedProfileChampionMeta>>(new Map());
  const lastInputsRef = useRef<{
    ramMetaSummary: ProfileChampionMeta[];
    rankedTierData: RankedTierListResponse | null;
    arenaTierData: ArenaTierListResponse | null;
    aramTierLists: Partial<Record<AramMode, AramChampionRank[]>>;
  } | null>(null);

  useEffect(() => {
    if (!isProfileActive) return;
    let cancelled = false;
    profileIpc
      .getCachedProfileMetaSummary()
      .then((list) => {
        if (!cancelled && Array.isArray(list)) {
          const nextFingerprint = buildProfileMetaFingerprint(list);
          if (nextFingerprint !== lastFingerprintRef.current) {
            lastFingerprintRef.current = nextFingerprint;
            setRamMetaSummary(list);
          }
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isProfileActive, locale]);

  return useMemo(() => {
    if (!isProfileActive) {
      return lastMapRef.current;
    }
    const prev = lastInputsRef.current;
    if (
      prev &&
      prev.ramMetaSummary === ramMetaSummary &&
      prev.rankedTierData === rankedTierData &&
      prev.arenaTierData === arenaTierData &&
      prev.aramTierLists === aramTierLists
    ) {
      return lastMapRef.current;
    }
    const merged = mergeProfileChampionMeta({
      ramMetaSummary,
      rankedTierData,
      arenaTierData,
      aramTierLists,
    });
    lastInputsRef.current = { ramMetaSummary, rankedTierData, arenaTierData, aramTierLists };
    lastMapRef.current = merged;
    return merged;
  }, [isProfileActive, ramMetaSummary, rankedTierData, arenaTierData, aramTierLists]);
}
