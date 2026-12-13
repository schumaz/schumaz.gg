import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { useArena } from "../useArena";
import { arenaIpc } from "../../../services/ipc";
import type { AppLocale } from "../../../types";
import { mockArenaMasterYiBuild, mockArenaTierResponse } from "./arenaFixtures";

describe("useArena lazy locale refetch", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("defers locale-switch champion build refetch via staleBuildRef while inactive and refetches on return", async () => {
    const tierSpy = vi.spyOn(arenaIpc, "getArenaTierList").mockResolvedValue(mockArenaTierResponse);
    const buildSpy = vi.spyOn(arenaIpc, "getArenaChampionBuild").mockResolvedValue(mockArenaMasterYiBuild);

    const { result, rerender } = renderHook(
      ({ isActive, locale }: { isActive: boolean; locale: AppLocale }) =>
        useArena(isActive, true, locale),
      { initialProps: { isActive: true, locale: "pt_BR" as AppLocale } }
    );

    await waitFor(() => expect(tierSpy).toHaveBeenCalledTimes(1));
    act(() => { result.current.selectChampion(mockArenaTierResponse.champions[0]); });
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
