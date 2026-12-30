import { describe, expect, it, vi, beforeEach } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useProfileMetaSummary } from "../useProfileMetaSummary";
import { profileIpc } from "../../../services/ipc";
import type { RankedTierListResponse } from "../../../types";

vi.mock("../../../services/ipc", () => ({
  profileIpc: {
    getCachedProfileMetaSummary: vi.fn(),
  },
}));

function makeRankedTier(id: number, tier: number): RankedTierListResponse {
  return {
    region: "global",
    tier: "emerald_plus",
    active_patch: "16.24",
    available_patches: ["16.24"],
    patch_fallback_applied: false,
    patch_protection_remaining_hours: null,
    champions: [
      {
        id,
        key: `Champ${id}`,
        name: `Champ${id}`,
        icon_url: "",
        lane: "mid",
        tier,
        rank: 1,
        overall_rank: 1,
        win_rate: 53,
        pick_rate: 10,
        ban_rate: 5,
        role_rate: 90,
      },
    ],
  };
}

describe("useProfileMetaSummary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(profileIpc.getCachedProfileMetaSummary).mockResolvedValue([
      {
        champion_id: 103,
        ranked_tier: 1,
        ranked_rank: 3,
        ranked_lane: "mid",
        arena_tier: null,
        arena_rank: null,
        aram_tier: null,
        aram_mayhem_tier: null,
      },
    ]);
  });

  it("keeps the last Map reference stable while inactive and merges live data when reactivated", async () => {
    const { result, rerender } = renderHook(
      ({ active, ranked }: { active: boolean; ranked: RankedTierListResponse | null }) =>
        useProfileMetaSummary(active, "pt_BR", ranked, null, {}),
      { initialProps: { active: true, ranked: null as RankedTierListResponse | null } }
    );

    await act(async () => {
      await Promise.resolve();
    });

    const activeMap = result.current;
    expect(activeMap.get(103)?.rankedTier).toBe(1);
    expect(profileIpc.getCachedProfileMetaSummary).toHaveBeenCalledTimes(1);

    // Deactivate Profile tab
    rerender({ active: false, ranked: null });
    const frozenMap = result.current;
    expect(frozenMap).toBe(activeMap);

    // Background tier data update while inactive must keep exact same Map reference
    const nextRanked = makeRankedTier(103, 0);
    rerender({ active: false, ranked: nextRanked });
    expect(result.current).toBe(frozenMap);
    expect(profileIpc.getCachedProfileMetaSummary).toHaveBeenCalledTimes(1);

    // Reactivating Profile merges the latest live tier data
    rerender({ active: true, ranked: nextRanked });
    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current).not.toBe(frozenMap);
    expect(result.current.get(103)?.rankedTier).toBe(0);
    expect(profileIpc.getCachedProfileMetaSummary).toHaveBeenCalledTimes(2);
  });
});
