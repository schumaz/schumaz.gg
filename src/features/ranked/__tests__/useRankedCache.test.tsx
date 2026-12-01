import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { buildRankedCacheKey, DEFAULT_RANKED_FILTERS, useRanked } from "../useRanked";
import { rankedIpc } from "../../../services/ipc";
import type { AppLocale, RankedTierListResponse } from "../../../types";
import { mockTierResponse } from "./rankedFixtures";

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
});
