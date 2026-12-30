import { describe, expect, it, vi, beforeEach } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useFavoriteChampions } from "../useFavoriteChampions";
import { settingsIpc } from "../../../services/ipc";
import type { AppSettings } from "../../../types";
import { makeDefaultMockAppSettings } from "../../../__tests__/appTestFixtures";

vi.mock("../../../services/ipc", () => ({
  settingsIpc: {
    setFavoriteChampions: vi.fn(),
  },
}));

function makeSettingsWithFavorites(favoriteChampions: number[]): AppSettings {
  const base = makeDefaultMockAppSettings();
  return {
    ...base,
    navigation: {
      ...base.navigation,
      favoriteChampions,
    },
  };
}

describe("useFavoriteChampions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("skips redundant second state update when backend echoes identical favorites", async () => {
    let resolveIpc!: (value: AppSettings) => void;
    vi.mocked(settingsIpc.setFavoriteChampions).mockReturnValueOnce(
      new Promise<AppSettings>((resolve) => {
        resolveIpc = resolve;
      })
    );

    let renderCount = 0;
    const { result } = renderHook(() => {
      renderCount += 1;
      return useFavoriteChampions();
    });
    expect(renderCount).toBe(1);

    act(() => {
      result.current.toggleFavoriteChampion(103);
    });
    expect(renderCount).toBe(2);
    expect(result.current.favoriteChampions).toEqual([103]);
    const optimisticRef = result.current.favoriteChampions;

    await act(async () => {
      resolveIpc(makeSettingsWithFavorites([103]));
      await Promise.resolve();
    });

    expect(renderCount).toBe(2);
    expect(result.current.favoriteChampions).toBe(optimisticRef);
  });

  it("commits backend favorites when returned list differs from optimistic state", async () => {
    let resolveIpc!: (value: AppSettings) => void;
    vi.mocked(settingsIpc.setFavoriteChampions).mockReturnValueOnce(
      new Promise<AppSettings>((resolve) => {
        resolveIpc = resolve;
      })
    );

    let renderCount = 0;
    const { result } = renderHook(() => {
      renderCount += 1;
      return useFavoriteChampions();
    });

    act(() => {
      result.current.toggleFavoriteChampion(103);
    });
    expect(renderCount).toBe(2);

    await act(async () => {
      resolveIpc(makeSettingsWithFavorites([103, 238]));
      await Promise.resolve();
    });

    expect(renderCount).toBe(3);
    expect(result.current.favoriteChampions).toEqual([103, 238]);
  });
});
