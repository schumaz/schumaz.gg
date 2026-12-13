import { describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ChampionBuild } from "../../types";
import { useTierBuildController } from "../useTierBuildController";

interface DummyFilters {
  patch: string | null;
}

interface DummyChampion {
  id: number;
  name: string;
}

const dummyBuild = { champion_id: 103, champion_name: "Ahri" } as unknown as ChampionBuild;

describe("useTierBuildController", () => {
  it("hydrates late savedFilters without persisting and retries failed tier/build fetches", async () => {
    const fetchTierList = vi
      .fn<(f: DummyFilters) => Promise<{ items: number }>>()
      .mockRejectedValueOnce("tier failed")
      .mockResolvedValueOnce({ items: 42 });
    const fetchChampionBuild = vi
      .fn<(c: DummyChampion, f: DummyFilters) => Promise<ChampionBuild>>()
      .mockRejectedValueOnce("build failed")
      .mockResolvedValueOnce(dummyBuild);
    const onPersistFilters = vi.fn();

    const { result, rerender } = renderHook(
      ({ savedFilters }: { savedFilters?: DummyFilters }) =>
        useTierBuildController<DummyFilters, { items: number }, DummyChampion, DummyFilters>({
          isActive: true,
          patch48hProtection: true,
          locale: "pt_BR",
          savedFilters,
          defaultFilters: { patch: null },
          extractIniFilters: (sf) => ({ patch: sf.patch?.trim() || null }),
          buildCacheKey: (f, p, l) => `${f.patch ?? ""}:${p ? "1" : "0"}:${l}`,
          fetchTierList,
          fetchChampionBuild,
          tierErrorKey: "ranked.fetchTierListError",
          buildErrorKey: "ranked.fetchBuildError",
          onPersistFilters,
        }),
      { initialProps: { savedFilters: undefined as DummyFilters | undefined } }
    );

    await waitFor(() => expect(result.current.tierError).toBe("tier failed"));
    expect(onPersistFilters).not.toHaveBeenCalled();

    rerender({ savedFilters: { patch: " 16.22 " } });
    expect(result.current.filters).toEqual({ patch: "16.22" });
    expect(onPersistFilters).not.toHaveBeenCalled();

    act(() => {
      void result.current.retryTierList();
    });
    await waitFor(() => expect(result.current.tierData).toEqual({ items: 42 }));
    expect(result.current.tierError).toBeNull();

    act(() => {
      result.current.selectChampion({ id: 103, name: "Ahri" });
    });
    await waitFor(() => expect(result.current.buildError).toBe("build failed"));

    act(() => {
      result.current.retryChampionBuild();
    });
    await waitFor(() => expect(result.current.championBuild).toEqual(dummyBuild));
    expect(result.current.buildError).toBeNull();
  });

  it("cancels in-flight champion build and runs onClearChampion when clearSelectedChampion is called", async () => {
    let resolveBuild!: (value: ChampionBuild) => void;
    const onClearChampion = vi.fn();

    const { result } = renderHook(() =>
      useTierBuildController<DummyFilters, { items: number }, DummyChampion, DummyFilters>({
        isActive: true,
        patch48hProtection: true,
        locale: "pt_BR",
        defaultFilters: { patch: null },
        extractIniFilters: (sf) => sf,
        buildCacheKey: (f, p, l) => `${f.patch ?? ""}:${p ? "1" : "0"}:${l}`,
        fetchTierList: vi.fn().mockResolvedValue({ items: 1 }),
        fetchChampionBuild: vi.fn().mockImplementation(
          () => new Promise<ChampionBuild>((resolve) => { resolveBuild = resolve; })
        ),
        tierErrorKey: "arenaTab.fetchTierListError",
        buildErrorKey: "arenaTab.fetchBuildError",
        onClearChampion,
      })
    );

    await waitFor(() => expect(result.current.tierData).toEqual({ items: 1 }));

    act(() => {
      result.current.selectChampion({ id: 11, name: "Master Yi" });
    });
    expect(result.current.buildLoading).toBe(true);

    act(() => {
      result.current.clearSelectedChampion();
    });
    expect(onClearChampion).toHaveBeenCalledTimes(1);
    expect(result.current.selectedChampion).toBeNull();
    expect(result.current.buildLoading).toBe(false);

    await act(async () => {
      resolveBuild(dummyBuild);
      await Promise.resolve();
    });
    expect(result.current.championBuild).toBeNull();
  });
});
