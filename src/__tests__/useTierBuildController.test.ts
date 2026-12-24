import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { useTierBuildController } from "../hooks/useTierBuildController";
import { mockAhriBuild } from "./mockAhriBuildFixture";

interface TestFilters {
  patch: string | null;
}

interface TestChampion {
  id: number;
  name: string;
}

describe("useTierBuildController — cacheEpoch invalidation", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("refetches tier list and selected champion build immediately when invalidateCache runs while tab is active", async () => {
    const fetchTierList = vi
      .fn()
      .mockResolvedValueOnce({ version: "16.1" })
      .mockResolvedValueOnce({ version: "16.2" });
    const fetchChampionBuild = vi
      .fn()
      .mockResolvedValueOnce({ ...mockAhriBuild, active_patch: "16.1" })
      .mockResolvedValueOnce({ ...mockAhriBuild, active_patch: "16.2" });

    const { result } = renderHook(() =>
      useTierBuildController<TestFilters, { version: string }, TestChampion, TestFilters>({
        isActive: true,
        patch48hProtection: true,
        locale: "pt_BR",
        defaultFilters: { patch: null },
        extractIniFilters: (saved) => saved,
        buildCacheKey: (f, prot, loc) => `${f.patch ?? ""}:${prot ? 1 : 0}:${loc}`,
        fetchTierList,
        fetchChampionBuild,
        tierErrorKey: "ranked.fetchTierListError",
        buildErrorKey: "ranked.fetchBuildError",
      })
    );

    await waitFor(() => expect(result.current.tierData).toEqual({ version: "16.1" }));

    act(() => {
      result.current.selectChampion({ id: 103, name: "Ahri" });
    });
    await waitFor(() => expect(result.current.championBuild?.active_patch).toBe("16.1"));
    expect(fetchTierList).toHaveBeenCalledTimes(1);
    expect(fetchChampionBuild).toHaveBeenCalledTimes(1);

    // Clear cache while the tab remains active -> cacheEpoch triggers immediate refetch of both
    act(() => {
      result.current.invalidateCache();
    });

    await waitFor(() => {
      expect(result.current.tierData).toEqual({ version: "16.2" });
      expect(result.current.championBuild?.active_patch).toBe("16.2");
    });
    expect(fetchTierList).toHaveBeenCalledTimes(2);
    expect(fetchChampionBuild).toHaveBeenCalledTimes(2);
  });

  it("defers refetch when invalidateCache runs while tab is inactive and refetches on re-activation", async () => {
    const fetchTierList = vi
      .fn()
      .mockResolvedValueOnce({ version: "16.1" })
      .mockResolvedValueOnce({ version: "16.2" });
    const fetchChampionBuild = vi
      .fn()
      .mockResolvedValueOnce({ ...mockAhriBuild, active_patch: "16.1" })
      .mockResolvedValueOnce({ ...mockAhriBuild, active_patch: "16.2" });

    const { result, rerender } = renderHook(
      ({ isActive }: { isActive: boolean }) =>
        useTierBuildController<TestFilters, { version: string }, TestChampion, TestFilters>({
          isActive,
          patch48hProtection: true,
          locale: "pt_BR",
          defaultFilters: { patch: null },
          extractIniFilters: (saved) => saved,
          buildCacheKey: (f, prot, loc) => `${f.patch ?? ""}:${prot ? 1 : 0}:${loc}`,
          fetchTierList,
          fetchChampionBuild,
          tierErrorKey: "ranked.fetchTierListError",
          buildErrorKey: "ranked.fetchBuildError",
        }),
      { initialProps: { isActive: true } }
    );

    await waitFor(() => expect(result.current.tierData).toEqual({ version: "16.1" }));
    act(() => {
      result.current.selectChampion({ id: 103, name: "Ahri" });
    });
    await waitFor(() => expect(result.current.championBuild?.active_patch).toBe("16.1"));

    rerender({ isActive: false });
    act(() => {
      result.current.invalidateCache();
    });

    expect(result.current.tierData).toBeNull();
    expect(result.current.championBuild).toBeNull();
    expect(fetchTierList).toHaveBeenCalledTimes(1);
    expect(fetchChampionBuild).toHaveBeenCalledTimes(1);

    rerender({ isActive: true });
    await waitFor(() => {
      expect(result.current.tierData).toEqual({ version: "16.2" });
      expect(result.current.championBuild?.active_patch).toBe("16.2");
    });
    expect(fetchTierList).toHaveBeenCalledTimes(2);
    expect(fetchChampionBuild).toHaveBeenCalledTimes(2);
  });
});
