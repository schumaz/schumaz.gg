import { StrictMode, type ReactNode } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { buildRankedCacheKey, DEFAULT_RANKED_FILTERS, useRanked } from "../useRanked";
import { rankedIpc } from "../../../services/ipc";
import type { AppLocale, ChampionBuild, RankedTierListResponse } from "../../../types";
import { mockAhriBuild, mockRankedChampions, mockTierResponse } from "./rankedFixtures";

describe("useRanked RAM cache locale scoping and sequence guards", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it("scopes cache key by locale, refetches on locale switch, and reuses cached locale on switch back", async () => {
    expect(buildRankedCacheKey(DEFAULT_RANKED_FILTERS, true, "pt_BR")).toBe(
      "global:emerald_plus::1:pt_BR"
    );
    expect(buildRankedCacheKey(DEFAULT_RANKED_FILTERS, true, "en_US")).toBe(
      "global:emerald_plus::1:en_US"
    );

    const ptResponse: RankedTierListResponse = {
      ...mockTierResponse,
      champions: [{ ...mockTierResponse.champions[0], name: "Bardo" }],
    };
    const enResponse: RankedTierListResponse = {
      ...mockTierResponse,
      champions: [{ ...mockTierResponse.champions[0], name: "Bard" }],
    };

    const tierSpy = vi
      .spyOn(rankedIpc, "getRankedTierList")
      .mockResolvedValueOnce(ptResponse)
      .mockResolvedValueOnce(enResponse);

    const { result, rerender } = renderHook(
      ({ locale }: { locale: AppLocale }) => useRanked(true, "D", true, locale),
      { initialProps: { locale: "pt_BR" as AppLocale } }
    );

    await waitFor(() => {
      expect(result.current.tierData?.champions[0].name).toBe("Bardo");
    });
    expect(tierSpy).toHaveBeenCalledTimes(1);

    rerender({ locale: "en_US" });
    await waitFor(() => {
      expect(result.current.tierData?.champions[0].name).toBe("Bard");
    });
    expect(tierSpy).toHaveBeenCalledTimes(2);

    rerender({ locale: "pt_BR" });
    await waitFor(() => {
      expect(result.current.tierData?.champions[0].name).toBe("Bardo");
    });
    expect(tierSpy).toHaveBeenCalledTimes(2);
  });

  it("ignores stale tier list rejection after a RAM cache hit", async () => {
    let rejectKr!: (reason?: unknown) => void;
    const krPromise = new Promise<RankedTierListResponse>((_resolve, reject) => {
      rejectKr = reject;
    });

    vi.spyOn(rankedIpc, "getRankedTierList")
      .mockResolvedValueOnce(mockTierResponse)
      .mockReturnValueOnce(krPromise);

    const { result } = renderHook(() => useRanked(true, "D", true, "pt_BR"));
    await waitFor(() => expect(result.current.tierData).toBeTruthy());

    act(() => {
      result.current.handleTierListFilterChange("region", "kr");
    });
    await waitFor(() => expect(result.current.tierLoading).toBe(true));

    act(() => {
      result.current.handleTierListFilterChange("region", "global");
    });
    await waitFor(() => expect(result.current.tierLoading).toBe(false));

    await act(async () => {
      rejectKr("KR request failed");
      await Promise.resolve();
    });

    expect(result.current.tierError).toBeNull();
    expect(result.current.tierData).toEqual(mockTierResponse);
  });

  it("persists filter changes once under StrictMode and refetches stale build after off-tab patch protection change", async () => {
    const tierSpy = vi.spyOn(rankedIpc, "getRankedTierList").mockResolvedValue(mockTierResponse);
    const buildSpy = vi.spyOn(rankedIpc, "getRankedChampionBuild").mockResolvedValue(mockAhriBuild);
    const onNavigationPatch = vi.fn();

    const wrapper = ({ children }: { children: ReactNode }) => <StrictMode>{children}</StrictMode>;
    const { result, rerender } = renderHook(
      ({ isActive, protection }: { isActive: boolean; protection: boolean }) =>
        useRanked(isActive, "D", protection, "pt_BR", { onNavigationPatch }),
      { initialProps: { isActive: true, protection: true }, wrapper }
    );

    await waitFor(() => expect(tierSpy).toHaveBeenCalledTimes(1));

    act(() => {
      result.current.handleTierListFilterChange("region", "br");
      result.current.handleTierListFilterChange("patch", "16.22");
    });
    expect(onNavigationPatch).toHaveBeenCalledTimes(2);
    expect(onNavigationPatch).toHaveBeenNthCalledWith(1, expect.objectContaining({ rankedFilterRegion: "br" }));
    expect(onNavigationPatch).toHaveBeenNthCalledWith(2, expect.objectContaining({ rankedFilterRegion: "br", rankedFilterPatch: "16.22" }));

    act(() => {
      result.current.selectChampion(mockRankedChampions[2]);
    });
    await waitFor(() => expect(buildSpy).toHaveBeenCalledTimes(1));

    rerender({ isActive: false, protection: true });
    act(() => {
      result.current.handlePatchProtectionChange();
    });
    rerender({ isActive: false, protection: false });
    expect(buildSpy).toHaveBeenCalledTimes(1);

    rerender({ isActive: true, protection: false });
    await waitFor(() => {
      expect(buildSpy).toHaveBeenCalledTimes(2);
      expect(buildSpy).toHaveBeenLastCalledWith(103, "mid", "emerald_plus", "br", null);
    });
  });

  it("resets tierLoading and buildLoading immediately when invalidateCache supersedes in-flight requests", async () => {
    let resolveTier!: (value: RankedTierListResponse) => void;
    let resolveBuild!: (value: ChampionBuild) => void;
    vi.spyOn(rankedIpc, "getRankedTierList").mockImplementationOnce(
      () => new Promise((resolve) => { resolveTier = resolve; })
    );
    vi.spyOn(rankedIpc, "getRankedChampionBuild").mockImplementationOnce(
      () => new Promise((resolve) => { resolveBuild = resolve; })
    );

    const { result, rerender } = renderHook(
      ({ isActive }: { isActive: boolean }) => useRanked(isActive, "D", true, "pt_BR"),
      { initialProps: { isActive: true } }
    );
    await waitFor(() => expect(result.current.tierLoading).toBe(true));

    act(() => { result.current.selectChampion(mockRankedChampions[2]); });
    expect(result.current.buildLoading).toBe(true);

    rerender({ isActive: false });
    act(() => { result.current.invalidateCache(); });
    expect(result.current.tierLoading).toBe(false);
    expect(result.current.buildLoading).toBe(false);

    await act(async () => {
      resolveTier(mockTierResponse);
      resolveBuild(mockAhriBuild);
      await Promise.resolve();
    });
    expect(result.current.tierData).toBeNull();
    expect(result.current.championBuild).toBeNull();
    expect(result.current.tierLoading).toBe(false);
    expect(result.current.buildLoading).toBe(false);
  });

  it("resets selectedRunePageIndex and selectedBuildIndex on detail and patch protection filter changes", async () => {
    vi.spyOn(rankedIpc, "getRankedTierList").mockResolvedValue(mockTierResponse);
    const buildSpy = vi.spyOn(rankedIpc, "getRankedChampionBuild").mockResolvedValue(mockAhriBuild);

    const { result } = renderHook(() => useRanked(true, "D", true, "pt_BR"));
    await waitFor(() => expect(result.current.tierData).toBeTruthy());

    act(() => { result.current.selectChampion(mockRankedChampions[2]); });
    await waitFor(() => expect(result.current.championBuild).toBeTruthy());

    act(() => {
      result.current.setSelectedRunePageIndex(1);
      result.current.setSelectedBuildIndex(1);
    });
    expect(result.current.selectedRunePageIndex).toBe(1);
    expect(result.current.selectedBuildIndex).toBe(1);

    act(() => { result.current.handleDetailFilterChange("tier", "diamond_plus"); });
    expect(result.current.selectedRunePageIndex).toBe(0);
    expect(result.current.selectedBuildIndex).toBe(0);
    await waitFor(() => expect(buildSpy).toHaveBeenCalledTimes(2));

    act(() => {
      result.current.setSelectedRunePageIndex(2);
      result.current.setSelectedBuildIndex(1);
    });
    act(() => { result.current.handlePatchProtectionChange(); });
    expect(result.current.selectedRunePageIndex).toBe(0);
    expect(result.current.selectedBuildIndex).toBe(0);
    await waitFor(() => expect(buildSpy).toHaveBeenCalledTimes(3));
  });

  it("defers locale-switch champion build refetch via staleBuildRef while inactive and refetches on return", async () => {
    const tierSpy = vi.spyOn(rankedIpc, "getRankedTierList").mockResolvedValue(mockTierResponse);
    const buildSpy = vi.spyOn(rankedIpc, "getRankedChampionBuild").mockResolvedValue(mockAhriBuild);

    const { result, rerender } = renderHook(
      ({ isActive, locale }: { isActive: boolean; locale: AppLocale }) =>
        useRanked(isActive, "D", true, locale),
      { initialProps: { isActive: true, locale: "pt_BR" as AppLocale } }
    );

    await waitFor(() => expect(tierSpy).toHaveBeenCalledTimes(1));
    act(() => { result.current.selectChampion(mockRankedChampions[2]); });
    await waitFor(() => expect(buildSpy).toHaveBeenCalledTimes(1));

    rerender({ isActive: false, locale: "pt_BR" });
    rerender({ isActive: false, locale: "en_US" });
    expect(tierSpy).toHaveBeenCalledTimes(1);
    expect(buildSpy).toHaveBeenCalledTimes(1);

    rerender({ isActive: true, locale: "en_US" });
    await waitFor(() => {
      expect(tierSpy).toHaveBeenCalledTimes(2);
      expect(buildSpy).toHaveBeenCalledTimes(2);
    });
  });
});
