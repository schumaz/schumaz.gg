import { useEffect, useMemo, useState } from "react";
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
 * and merges it with any live Ranked/Arena/ARAM tier lists and personal favorites.
 */
export function useProfileMetaSummary(
  isProfileActive: boolean,
  locale: AppLocale,
  rankedTierData: RankedTierListResponse | null,
  arenaTierData: ArenaTierListResponse | null,
  aramTierLists: Partial<Record<AramMode, AramChampionRank[]>>,
  favoriteChampionIds: ReadonlySet<number>
): ReadonlyMap<number, MergedProfileChampionMeta> {
  const [ramMetaSummary, setRamMetaSummary] = useState<ProfileChampionMeta[]>([]);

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

  return useMemo(
    () =>
      mergeProfileChampionMeta({
        ramMetaSummary,
        rankedTierData,
        arenaTierData,
        aramTierLists,
        favoriteChampionIds,
      }),
    [ramMetaSummary, rankedTierData, arenaTierData, aramTierLists, favoriteChampionIds]
  );
}
