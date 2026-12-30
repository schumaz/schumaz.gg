import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { profileIpc } from "../../../services/ipc";
import type { AppLocale, CachedProfileResult, PlayerProfile, SummonerInfo } from "../../../types";
import { usePlayerProfile } from "../usePlayerProfile";

const makeSummoner = (summonerId = 777, gameName = "Schuma"): SummonerInfo => ({
  summonerId,
  gameName,
  tagLine: "BR1",
  displayName: gameName,
  summonerLevel: 300,
  profileIconId: 548,
});

const makeProfile = (summonerId = 777, skinName = "Ahri"): PlayerProfile => ({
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

const makeCache = (summonerId: number, isStale: boolean, skinName = "Ahri"): CachedProfileResult => ({
  profile: makeProfile(summonerId, skinName),
  createdAtUnix: 1700000000,
  isStale,
});

describe("usePlayerProfile startup cache deduplication (MAX-07.5)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(profileIpc, "onProfileRefreshRequested").mockResolvedValue(() => {});
  });

  afterEach(() => vi.restoreAllMocks());

  it("skips redundant getCachedPlayerProfile(summonerId) when LCU connects with the same fresh startup account", async () => {
    const cachedSpy = vi
      .spyOn(profileIpc, "getCachedPlayerProfile")
      .mockResolvedValue(makeCache(777, false, "Cached Fresh"));
    const liveSpy = vi
      .spyOn(profileIpc, "getPlayerProfile")
      .mockResolvedValue(makeProfile(777, "Live"));

    const { result, rerender } = renderHook(
      ({ summoner }: { summoner: SummonerInfo | null }) => usePlayerProfile(summoner, "pt_BR"),
      { initialProps: { summoner: null as SummonerInfo | null } }
    );

    await waitFor(() => expect(result.current.profile?.background_skin_name).toBe("Cached Fresh"));
    expect(cachedSpy).toHaveBeenCalledTimes(1);
    expect(cachedSpy).toHaveBeenCalledWith(null);

    rerender({ summoner: makeSummoner(777) });
    await act(async () => {
      await Promise.resolve();
    });

    expect(cachedSpy).toHaveBeenCalledTimes(1);
    expect(liveSpy).not.toHaveBeenCalled();
    expect(result.current.profile?.background_skin_name).toBe("Cached Fresh");
    expect(result.current.profileInitialReady).toBe(true);
  });

  it("skips 2nd cache IPC and silently revalidates when startup cache for the same account is stale", async () => {
    const cachedSpy = vi
      .spyOn(profileIpc, "getCachedPlayerProfile")
      .mockResolvedValue(makeCache(777, true, "Cached Stale"));
    const liveSpy = vi
      .spyOn(profileIpc, "getPlayerProfile")
      .mockResolvedValue(makeProfile(777, "Live Revalidated"));

    const { result, rerender } = renderHook(
      ({ summoner }: { summoner: SummonerInfo | null }) => usePlayerProfile(summoner, "pt_BR"),
      { initialProps: { summoner: null as SummonerInfo | null } }
    );

    await waitFor(() => expect(result.current.profile?.background_skin_name).toBe("Cached Stale"));
    expect(cachedSpy).toHaveBeenCalledTimes(1);

    rerender({ summoner: makeSummoner(777) });

    await waitFor(() => expect(result.current.profile?.background_skin_name).toBe("Live Revalidated"));
    expect(cachedSpy).toHaveBeenCalledTimes(1);
    expect(liveSpy).toHaveBeenCalledTimes(1);
    expect(liveSpy).toHaveBeenCalledWith(true);
    expect(result.current.profileLoading).toBe(false);
  });

  it("fetches cache normally when LCU connects with a different account than startup hydration", async () => {
    const cachedSpy = vi
      .spyOn(profileIpc, "getCachedPlayerProfile")
      .mockResolvedValueOnce(makeCache(777, false, "Account A"))
      .mockResolvedValueOnce(makeCache(888, false, "Account B"));
    const liveSpy = vi.spyOn(profileIpc, "getPlayerProfile");

    const { result, rerender } = renderHook(
      ({ summoner }: { summoner: SummonerInfo | null }) => usePlayerProfile(summoner, "pt_BR"),
      { initialProps: { summoner: null as SummonerInfo | null } }
    );

    await waitFor(() => expect(result.current.profile?.summoner.summonerId).toBe(777));

    rerender({ summoner: makeSummoner(888, "Other") });
    expect(result.current.profile).toBeNull();

    await waitFor(() => expect(result.current.profile?.background_skin_name).toBe("Account B"));
    expect(cachedSpy).toHaveBeenCalledTimes(2);
    expect(cachedSpy).toHaveBeenNthCalledWith(1, null);
    expect(cachedSpy).toHaveBeenNthCalledWith(2, 888);
    expect(liveSpy).not.toHaveBeenCalled();
  });

  it("re-queries cache on later reconnect or after locale change invalidates startup cache", async () => {
    const cachedSpy = vi
      .spyOn(profileIpc, "getCachedPlayerProfile")
      .mockResolvedValueOnce(makeCache(777, false, "Startup PT"))
      .mockResolvedValueOnce(makeCache(777, false, "Locale EN"))
      .mockResolvedValueOnce(makeCache(777, false, "Connect EN"))
      .mockResolvedValueOnce(makeCache(777, false, "Reconnect EN"));

    const { result, rerender } = renderHook(
      ({ summoner, locale }: { summoner: SummonerInfo | null; locale: AppLocale }) =>
        usePlayerProfile(summoner, locale),
      { initialProps: { summoner: null as SummonerInfo | null, locale: "pt_BR" as AppLocale } }
    );

    await waitFor(() => expect(result.current.profile?.background_skin_name).toBe("Startup PT"));

    // Locale change while disconnected invalidates initialCacheRef
    rerender({ summoner: null, locale: "en_US" });
    await waitFor(() => expect(result.current.profile?.background_skin_name).toBe("Locale EN"));

    // Connecting now must query cache for 777
    rerender({ summoner: makeSummoner(777), locale: "en_US" });
    await waitFor(() => expect(result.current.profile?.background_skin_name).toBe("Connect EN"));

    // Disconnect then reconnect must query cache again
    rerender({ summoner: null, locale: "en_US" });
    rerender({ summoner: makeSummoner(777), locale: "en_US" });
    await waitFor(() => expect(result.current.profile?.background_skin_name).toBe("Reconnect EN"));
    expect(cachedSpy).toHaveBeenCalledTimes(4);
  });
});
