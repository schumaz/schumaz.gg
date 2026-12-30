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
  const lastMapRef = useRef<ReadonlyMap<number, MergedProfileChampionMeta>>(new Map());

  useEffect(() => {
    if (!isProfileActive) return;
    let cancelled = false;
    profileIpc
      .getCachedProfileMetaSummary()
      .then((list) => {
        if (!cancelled && Array.isArray(list)) {
          setRamMetaSummary(list);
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
    const merged = mergeProfileChampionMeta({
      ramMetaSummary,
      rankedTierData,
      arenaTierData,
      aramTierLists,
    });
    lastMapRef.current = merged;
    return merged;
  }, [isProfileActive, ramMetaSummary, rankedTierData, arenaTierData, aramTierLists]);
}
