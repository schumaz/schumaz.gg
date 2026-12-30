import { useCallback, useRef, useState } from "react";
import { settingsIpc } from "../../services/ipc";
import {
  isValidAppSettings,
  normalizeFavoriteChampions,
  toggleFavoriteChampionId,
} from "./preferencesStorage";

export function useFavoriteChampions() {
  const [favoriteChampions, setFavoriteChampions] = useState<number[]>([]);
  const favoritesRef = useRef<number[]>(favoriteChampions);
  const seqRef = useRef<number>(0);

  const getFavoritesSeq = useCallback(() => seqRef.current, []);

  const invalidateFavoritesSeq = useCallback(() => {
    seqRef.current += 1;
  }, []);

  const hydrateFavoritesFromIni = useCallback(
    (ids: readonly number[] | undefined | null, expectedSeq: number) => {
      if (seqRef.current !== expectedSeq) return;
      const normalized = normalizeFavoriteChampions(ids);
      favoritesRef.current = normalized;
      setFavoriteChampions(normalized);
    },
    []
  );

  const commitFavorites = useCallback((nextIds: number[]) => {
    const seq = ++seqRef.current;
    const normalized = normalizeFavoriteChampions(nextIds);
    favoritesRef.current = normalized;
    setFavoriteChampions(normalized);
    settingsIpc
      .setFavoriteChampions(normalized)
      .then((updated) => {
        if (seqRef.current === seq && isValidAppSettings(updated)) {
          const committed = normalizeFavoriteChampions(updated.navigation.favoriteChampions);
          const prev = favoritesRef.current;
          if (committed.length === prev.length && committed.every((id, i) => id === prev[i])) {
            return;
          }
          favoritesRef.current = committed;
          setFavoriteChampions(committed);
        }
      })
      .catch(() => {});
  }, []);

  const toggleFavoriteChampion = useCallback(
    (championId: number) => {
      commitFavorites(toggleFavoriteChampionId(favoritesRef.current, championId));
    },
    [commitFavorites]
  );

  const resetFavoriteChampions = useCallback(() => {
    commitFavorites([]);
  }, [commitFavorites]);

  return {
    favoriteChampions,
    getFavoritesSeq,
    invalidateFavoritesSeq,
    hydrateFavoritesFromIni,
    toggleFavoriteChampion,
    resetFavoriteChampions,
  };
}
