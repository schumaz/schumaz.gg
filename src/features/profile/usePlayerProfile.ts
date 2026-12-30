import { useState, useEffect, useRef, useCallback } from "react";
import { AppLocale, CachedProfileResult, PlayerProfile, SummonerInfo } from "../../types";
import { profileIpc, type UnlistenFn } from "../../services/ipc";
import { translate } from "../../i18n";

export const PROFILE_REFRESH_COOLDOWN_SECS = 30;

function isValidCachedProfileResult(value: unknown): value is CachedProfileResult {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<CachedProfileResult>;
  return Boolean(
    candidate.profile &&
      typeof candidate.profile === "object" &&
      candidate.profile.summoner &&
      typeof candidate.profile.summoner.summonerId === "number"
  );
}

export function usePlayerProfile(summoner: SummonerInfo | null, locale: AppLocale = "pt_BR") {
  const [profile, setProfile] = useState<PlayerProfile | null>(null);
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [refreshCooldownUntilMs, setRefreshCooldownUntilMs] = useState(0);
  const [profileInitialReady, setProfileInitialReady] = useState(false);

  const fetchSeqRef = useRef(0);
  const lastSummonerIdRef = useRef<number | null>(null);
  const isFetchingRef = useRef(false);
  const refreshCooldownUntilMsRef = useRef(0);
  const initialCacheRef = useRef<{ summonerId: number; isStale: boolean } | null>(null);
  const prevLocaleRef = useRef<AppLocale>(locale);
  const localeRef = useRef<AppLocale>(locale);
  localeRef.current = locale;
  const summonerRef = useRef<SummonerInfo | null>(summoner);
  summonerRef.current = summoner;
  const profileRef = useRef<PlayerProfile | null>(profile);
  profileRef.current = profile;

  const fetchProfile = useCallback(
    async (withCooldown: boolean, forceRefresh: boolean, showLoadingSpinner = true) => {
      if (!summonerRef.current || isFetchingRef.current) return;

      const seq = ++fetchSeqRef.current;
      isFetchingRef.current = true;
      if (showLoadingSpinner) setProfileLoading(true);
      setProfileError(null);
      if (withCooldown) {
        const until = Date.now() + PROFILE_REFRESH_COOLDOWN_SECS * 1000;
        refreshCooldownUntilMsRef.current = until;
        setRefreshCooldownUntilMs(until);
      }

      try {
        const data = await profileIpc.getPlayerProfile(forceRefresh);
        if (fetchSeqRef.current === seq && data && "summoner" in data) {
          setProfile(data);
        }
      } catch (err: unknown) {
        if (fetchSeqRef.current === seq) {
          setProfileError(
            typeof err === "string" ? err : translate(localeRef.current, "profile.fetchError")
          );
        }
      } finally {
        if (fetchSeqRef.current === seq) {
          isFetchingRef.current = false;
          setProfileLoading(false);
        }
      }
    },
    []
  );

  // Instant 0ms startup hydration from disk cache before LCU connects
  useEffect(() => {
    if (summonerRef.current !== null) {
      setProfileInitialReady(true);
      return;
    }
    let active = true;
    profileIpc
      .getCachedPlayerProfile(null)
      .then((cached) => {
        if (active && lastSummonerIdRef.current === null && summonerRef.current === null && isValidCachedProfileResult(cached)) {
          initialCacheRef.current = { summonerId: cached.profile.summoner.summonerId, isStale: Boolean(cached.isStale) };
          profileRef.current = cached.profile;
          setProfile(cached.profile);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setProfileInitialReady(true);
      });
    return () => { active = false; };
  }, []);

  const refreshProfile = useCallback(() => {
    if (!summoner || Date.now() < refreshCooldownUntilMsRef.current || isFetchingRef.current) return;
    fetchProfile(true, true, true);
  }, [summoner, fetchProfile]);

  // Re-localize cached/live profile when language changes
  useEffect(() => {
    if (prevLocaleRef.current === locale) return;
    prevLocaleRef.current = locale;
    initialCacheRef.current = null;

    const localeSeq = ++fetchSeqRef.current;
    isFetchingRef.current = false;
    setProfileLoading(false);

    const targetSummonerId =
      summonerRef.current?.summonerId ?? profileRef.current?.summoner.summonerId ?? null;
    if (targetSummonerId === null) {
      if (summonerRef.current) fetchProfile(false, false, true);
      return;
    }

    let cancelled = false;
    const fallbackToLiveFetch = () => {
      if (cancelled || fetchSeqRef.current !== localeSeq) return;
      if (summonerRef.current) {
        isFetchingRef.current = false;
        fetchProfile(false, false, true);
      }
    };

    profileIpc
      .getCachedPlayerProfile(targetSummonerId)
      .then((cached) => {
        if (cancelled || fetchSeqRef.current !== localeSeq) return;
        if (isValidCachedProfileResult(cached)) {
          setProfile(cached.profile);
        } else {
          fallbackToLiveFetch();
        }
      })
      .catch(fallbackToLiveFetch);

    return () => {
      cancelled = true;
    };
  }, [locale, fetchProfile]);

  const summonerId = summoner?.summonerId ?? null;

  // LCU connection / account switch handling with Stale-While-Revalidate (> 5 min)
  useEffect(() => {
    if (summonerId === null) {
      fetchSeqRef.current += 1;
      lastSummonerIdRef.current = null;
      initialCacheRef.current = null;
      isFetchingRef.current = false;
      refreshCooldownUntilMsRef.current = 0;
      setProfileLoading(false);
      setProfileError(null);
      setRefreshCooldownUntilMs(0);
      return;
    }

    lastSummonerIdRef.current = summonerId;
    isFetchingRef.current = false;
    refreshCooldownUntilMsRef.current = 0;
    setProfileLoading(false);
    setRefreshCooldownUntilMs(0);

    const initialCache = initialCacheRef.current;
    initialCacheRef.current = null;
    const hasMatchingInitialCache =
      initialCache !== null &&
      initialCache.summonerId === summonerId &&
      profileRef.current?.summoner.summonerId === summonerId;

    if (profileRef.current?.summoner.summonerId !== summonerId) {
      setProfile(null);
      setProfileError(null);
    }

    let cancelled = false;
    const connectSeq = ++fetchSeqRef.current;

    const hydrateAndRevalidate = async () => {
      if (hasMatchingInitialCache) {
        setProfileError(null);
        setProfileInitialReady(true);
        if (initialCache.isStale && !cancelled && fetchSeqRef.current === connectSeq) {
          await fetchProfile(false, true, false);
        }
        return;
      }

      try {
        const cached = await profileIpc.getCachedPlayerProfile(summonerId);
        if (cancelled || fetchSeqRef.current !== connectSeq) return;
        if (isValidCachedProfileResult(cached) && cached.profile.summoner.summonerId === summonerId) {
          setProfile(cached.profile);
          setProfileError(null);
          setProfileInitialReady(true);
          if (!cached.isStale) return;
          await fetchProfile(false, true, false);
          return;
        }
      } catch {
        // Fall through to live fetch
      }

      if (!cancelled && fetchSeqRef.current === connectSeq) await fetchProfile(false, false, true);
      if (!cancelled) setProfileInitialReady(true);
    };

    hydrateAndRevalidate();
    return () => { cancelled = true; };
  }, [summonerId, fetchProfile]);

  // Force refresh on post-match events (`profile-refresh-requested` / `match-ended`)
  useEffect(() => {
    let disposed = false;
    let unlistenRefresh: UnlistenFn | undefined;
    profileIpc
      .onProfileRefreshRequested(() => {
        if (!disposed && summonerRef.current) {
          isFetchingRef.current = false;
          fetchProfile(false, true, true);
        }
      })
      .then((unlisten) => {
        if (disposed) unlisten?.();
        else unlistenRefresh = unlisten;
      })
      .catch(() => {});

    return () => {
      disposed = true;
      unlistenRefresh?.();
      unlistenRefresh = undefined;
    };
  }, [fetchProfile]);

  return { profile, profileLoading, profileError, refreshCooldownUntilMs, refreshProfile, profileInitialReady };
}
