import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { profileIpc, type UnlistenFn } from "../../../services/ipc";
import { translate } from "../../../i18n";
import type { AppLocale, CachedProfileResult, PlayerProfile, SummonerInfo } from "../../../types";
import { usePlayerProfile } from "../usePlayerProfile";

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const makeSummoner = (summonerId = 777, gameName = "Schuma"): SummonerInfo => ({
  summonerId,
  gameName,
  tagLine: "BR1",
  displayName: gameName,
  summonerLevel: 300,
  profileIconId: 548,
});

const makeProfile = (summonerId = 777, skinName = "Ahri PT"): PlayerProfile => ({
  summoner: makeSummoner(summonerId),
  profile_icon_url: "https://ddragon.leagueoflegends.com/cdn/16.22.1/img/profileicon/548.png",
  background_skin_id: 103015,
  background_skin_name: skinName,
  background_splash_url: "https://ddragon.leagueoflegends.com/cdn/img/champion/splash/Ahri_15.jpg",
  background_splash_fallback_url:
    "https://ddragon.leagueoflegends.com/cdn/img/champion/splash/Ahri_0.jpg",
  ranked_stats: [],
  top_masteries: [],
  recent_matches: [],
});

const makeFreshCache = (summonerId: number, skinName: string): CachedProfileResult => ({
  profile: makeProfile(summonerId, skinName),
  createdAtUnix: 1700000000,
  isStale: false,
});

describe("usePlayerProfile race conditions (MAX-09.2)", () => {
  beforeEach(() => vi.restoreAllMocks());
  afterEach(() => vi.restoreAllMocks());

  it("reads locale via ref in fetchProfile without re-subscribing listeners and localizes errors with latest locale", async () => {
    const summoner = makeSummoner(777);
    const unlisten = vi.fn<UnlistenFn>();
    const onRefreshSpy = vi
      .spyOn(profileIpc, "onProfileRefreshRequested")
      .mockResolvedValue(unlisten);
    vi.spyOn(profileIpc, "getCachedPlayerProfile")
      .mockResolvedValueOnce(makeFreshCache(777, "Ahri PT"))
      .mockResolvedValueOnce(null);
    const getPlayerProfileSpy = vi
      .spyOn(profileIpc, "getPlayerProfile")
      .mockRejectedValueOnce(new Error("network failure"));

    const { result, rerender } = renderHook(
      ({ locale }: { locale: AppLocale }) => usePlayerProfile(summoner, locale),
      { initialProps: { locale: "pt_BR" as AppLocale } }
    );

    await waitFor(() => expect(result.current.profile?.background_skin_name).toBe("Ahri PT"));
    expect(onRefreshSpy).toHaveBeenCalledTimes(1);

    rerender({ locale: "en_US" });

    await waitFor(() =>
      expect(result.current.profileError).toBe(translate("en_US", "profile.fetchError"))
    );
    expect(getPlayerProfileSpy).toHaveBeenCalledTimes(1);
    expect(onRefreshSpy).toHaveBeenCalledTimes(1);
    expect(unlisten).not.toHaveBeenCalled();
  });

  it("keeps isFetchingRef locked until the latest fetch seq settles and resets it on account switch", async () => {
    const summonerA = makeSummoner(777, "UserA");
    const summonerB = makeSummoner(888, "UserB");

    let refreshEventHandler: (() => void) | undefined;
    vi.spyOn(profileIpc, "onProfileRefreshRequested").mockImplementation(async (handler) => {
      refreshEventHandler = handler;
      return () => {};
    });
    vi.spyOn(profileIpc, "getCachedPlayerProfile").mockResolvedValue(null);

    const fetch1 = createDeferred<PlayerProfile>();
    const fetch2 = createDeferred<PlayerProfile>();
    const fetch3 = createDeferred<PlayerProfile>();
    const getPlayerProfileSpy = vi
      .spyOn(profileIpc, "getPlayerProfile")
      .mockImplementationOnce(() => fetch1.promise)
      .mockImplementationOnce(() => fetch2.promise)
      .mockImplementationOnce(() => fetch3.promise);

    const { result, rerender } = renderHook(
      ({ summoner }: { summoner: SummonerInfo }) => usePlayerProfile(summoner, "pt_BR"),
      { initialProps: { summoner: summonerA } }
    );

    await waitFor(() => expect(getPlayerProfileSpy).toHaveBeenCalledTimes(1));
    expect(result.current.profileLoading).toBe(true);

    // Supersede fetch #1 with post-match refresh fetch #2.
    act(() => refreshEventHandler?.());
    expect(getPlayerProfileSpy).toHaveBeenCalledTimes(2);

    // Settling stale fetch #1 must NOT release isFetchingRef or clear profileLoading.
    await act(async () => {
      fetch1.resolve(makeProfile(777, "StaleFirst"));
      await fetch1.promise;
    });
    expect(result.current.profile).toBeNull();
    expect(result.current.profileLoading).toBe(true);

    // Guarded manual refresh must remain blocked while fetch #2 is still in flight.
    act(() => result.current.refreshProfile());
    expect(getPlayerProfileSpy).toHaveBeenCalledTimes(2);

    // Account switch must reset isFetchingRef so summonerB can fetch without waiting for fetch #2.
    rerender({ summoner: summonerB });
    await waitFor(() => expect(getPlayerProfileSpy).toHaveBeenCalledTimes(3));

    await act(async () => {
      fetch2.resolve(makeProfile(777, "StaleSecond"));
      await fetch2.promise;
    });
    expect(result.current.profile).toBeNull();
    expect(result.current.profileLoading).toBe(true);

    await act(async () => {
      fetch3.resolve(makeProfile(888, "LatestB"));
      await fetch3.promise;
    });
    expect(result.current.profile?.background_skin_name).toBe("LatestB");
    expect(result.current.profileLoading).toBe(false);
  });

  it("ignores stale locale-change cache responses after rapid toggle and unmount", async () => {
    const summoner = makeSummoner(777);
    vi.spyOn(profileIpc, "onProfileRefreshRequested").mockResolvedValue(() => {});

    const enCache = createDeferred<CachedProfileResult | null>();
    const ptCache = createDeferred<CachedProfileResult | null>();
    const unmountCache = createDeferred<CachedProfileResult | null>();

    vi.spyOn(profileIpc, "getCachedPlayerProfile")
      .mockResolvedValueOnce(makeFreshCache(777, "Initial PT"))
      .mockImplementationOnce(() => enCache.promise)
      .mockImplementationOnce(() => ptCache.promise)
      .mockImplementationOnce(() => unmountCache.promise);
    const getPlayerProfileSpy = vi
      .spyOn(profileIpc, "getPlayerProfile")
      .mockResolvedValue(makeProfile(777, "ShouldNotRun"));

    const { result, rerender, unmount } = renderHook(
      ({ locale }: { locale: AppLocale }) => usePlayerProfile(summoner, locale),
      { initialProps: { locale: "pt_BR" as AppLocale } }
    );

    await waitFor(() => {
      expect(result.current.profile?.background_skin_name).toBe("Initial PT");
    });

    // Rapid toggle pt_BR -> en_US -> pt_BR while en_US cache lookup is still pending.
    rerender({ locale: "en_US" });
    rerender({ locale: "pt_BR" });

    await act(async () => {
      ptCache.resolve(makeFreshCache(777, "Fresh PT"));
      await ptCache.promise;
    });
    expect(result.current.profile?.background_skin_name).toBe("Fresh PT");

    await act(async () => {
      enCache.resolve(makeFreshCache(777, "Stale EN"));
      await enCache.promise;
    });
    expect(result.current.profile?.background_skin_name).toBe("Fresh PT");

    // Unmounting before a locale lookup rejects must not trigger a fallback live fetch.
    rerender({ locale: "en_US" });
    unmount();

    await act(async () => {
      unmountCache.reject(new Error("cache error"));
      await unmountCache.promise.catch(() => {});
    });
    expect(getPlayerProfileSpy).not.toHaveBeenCalled();
  });

  it("ignores stale locale-change cache lookup when superseded by a live refresh via fetchSeqRef", async () => {
    const summoner = makeSummoner(777);
    vi.spyOn(profileIpc, "onProfileRefreshRequested").mockResolvedValue(() => {});

    const localeCache = createDeferred<CachedProfileResult | null>();
    const liveRefresh = createDeferred<PlayerProfile>();

    vi.spyOn(profileIpc, "getCachedPlayerProfile")
      .mockResolvedValueOnce(makeFreshCache(777, "Initial PT"))
      .mockImplementationOnce(() => localeCache.promise);
    const getPlayerProfileSpy = vi
      .spyOn(profileIpc, "getPlayerProfile")
      .mockImplementationOnce(() => liveRefresh.promise);

    const { result, rerender } = renderHook(
      ({ locale }: { locale: AppLocale }) => usePlayerProfile(summoner, locale),
      { initialProps: { locale: "pt_BR" as AppLocale } }
    );

    await waitFor(() => expect(result.current.profile?.background_skin_name).toBe("Initial PT"));

    rerender({ locale: "en_US" });
    act(() => result.current.refreshProfile());
    expect(getPlayerProfileSpy).toHaveBeenCalledTimes(1);

    await act(async () => {
      liveRefresh.resolve(makeProfile(777, "Live EN"));
      await liveRefresh.promise;
    });
    expect(result.current.profile?.background_skin_name).toBe("Live EN");

    await act(async () => {
      localeCache.resolve(makeFreshCache(777, "Stale Cached EN"));
      await localeCache.promise;
    });
    expect(result.current.profile?.background_skin_name).toBe("Live EN");
    expect(getPlayerProfileSpy).toHaveBeenCalledTimes(1);
  });
});
