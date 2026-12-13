import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { useAram } from "../useAram";
import { aramIpc } from "../../../services/ipc";
import type { AppLocale, AramMode } from "../../../types";
import { mockAhriBuild } from "../../../__tests__/mockAhriBuildFixture";
import { mockAhriAugments, mockAramChampions, mockMayhemChampions } from "./aramFixtures";

describe("useAram INI hydration and deferred augments fetch", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("hydrates from INI once off-tab without fetching augments until ARAM Mayhem becomes active", async () => {
    const tierSpy = vi.spyOn(aramIpc, "getAramTierList").mockResolvedValue(mockMayhemChampions);
    const augSpy = vi.spyOn(aramIpc, "getAramMayhemAugments").mockResolvedValue(mockAhriAugments);
    const onNavigationPatch = vi.fn();

    const { result, rerender } = renderHook(
      ({
        isActive,
        savedAramMode,
        savedLastChampion,
      }: {
        isActive: boolean;
        savedAramMode: AramMode | null;
        savedLastChampion: string | null;
      }) =>
        useAram(isActive, null, "pt_BR", {
          savedAramMode,
          savedLastChampion,
          onNavigationPatch,
        }),
      {
        initialProps: {
          isActive: false,
          savedAramMode: null as AramMode | null,
          savedLastChampion: null as string | null,
        },
      }
    );

    expect(result.current.savedMode).toBeNull();
    expect(result.current.showChooser).toBe(true);
    expect(augSpy).not.toHaveBeenCalled();

    rerender({
      isActive: false,
      savedAramMode: "aram_mayhem",
      savedLastChampion: "Ahri",
    });

    expect(result.current.savedMode).toBe("aram_mayhem");
    expect(result.current.showChooser).toBe(false);
    expect(result.current.selectedChampionKey).toBe("ahri");
    expect(augSpy).not.toHaveBeenCalled();
    expect(tierSpy).not.toHaveBeenCalled();

    rerender({
      isActive: true,
      savedAramMode: "aram_mayhem",
      savedLastChampion: "Ahri",
    });

    await waitFor(() => {
      expect(tierSpy).toHaveBeenCalledWith("aram_mayhem");
      expect(augSpy).toHaveBeenCalledWith("ahri");
      expect(result.current.augmentsByChampion.ahri).toEqual(mockAhriAugments);
    });
  });

  it("does not re-hydrate savedMode/showChooser on locale change after initial INI hydration", async () => {
    vi.spyOn(aramIpc, "getAramTierList").mockImplementation((mode) =>
      Promise.resolve(mode === "aram" ? mockAramChampions : mockMayhemChampions)
    );
    const augSpy = vi.spyOn(aramIpc, "getAramMayhemAugments").mockResolvedValue(mockAhriAugments);
    const onNavigationPatch = vi.fn();

    const { result, rerender } = renderHook(
      ({
        isActive,
        locale,
        savedAramMode,
        savedLastChampion,
      }: {
        isActive: boolean;
        locale: AppLocale;
        savedAramMode: AramMode | null;
        savedLastChampion: string | null;
      }) =>
        useAram(isActive, null, locale, {
          savedAramMode,
          savedLastChampion,
          onNavigationPatch,
        }),
      {
        initialProps: {
          isActive: false,
          locale: "pt_BR" as AppLocale,
          savedAramMode: null as AramMode | null,
          savedLastChampion: null as string | null,
        },
      }
    );

    rerender({
      isActive: false,
      locale: "pt_BR",
      savedAramMode: "aram_mayhem",
      savedLastChampion: "ahri",
    });

    expect(result.current.savedMode).toBe("aram_mayhem");
    expect(augSpy).not.toHaveBeenCalled();

    act(() => {
      result.current.selectMode("aram");
    });
    expect(result.current.savedMode).toBe("aram");
    expect(result.current.showChooser).toBe(false);

    rerender({
      isActive: true,
      locale: "en_US",
      savedAramMode: "aram_mayhem",
      savedLastChampion: "ahri",
    });

    await waitFor(() => {
      expect(result.current.tierLists.aram).toEqual(mockAramChampions);
    });
    expect(result.current.savedMode).toBe("aram");
    expect(result.current.showChooser).toBe(false);
    expect(augSpy).not.toHaveBeenCalled();
  });

  it("keeps augments deferred during Classic ARAM and chooser, fetching only when Mayhem is active", async () => {
    vi.spyOn(aramIpc, "getAramTierList").mockImplementation((mode) =>
      Promise.resolve(mode === "aram" ? mockAramChampions : mockMayhemChampions)
    );
    const augSpy = vi.spyOn(aramIpc, "getAramMayhemAugments").mockResolvedValue(mockAhriAugments);

    const { result } = renderHook(() =>
      useAram(true, null, "pt_BR", {
        savedAramMode: "aram",
        savedLastChampion: "ahri",
      })
    );

    await waitFor(() => {
      expect(result.current.tierLists.aram).toEqual(mockAramChampions);
    });
    expect(augSpy).not.toHaveBeenCalled();

    act(() => {
      result.current.handleAramDockClick(true);
    });
    expect(result.current.showChooser).toBe(true);
    expect(augSpy).not.toHaveBeenCalled();

    act(() => {
      result.current.selectMode("aram_mayhem");
    });

    await waitFor(() => {
      expect(augSpy).toHaveBeenCalledWith("ahri");
      expect(result.current.augmentsByChampion.ahri).toEqual(mockAhriAugments);
    });
  });

  it("marks Classic ARAM build stale when handlePatchProtectionChange occurs while inactive and refetches on return", async () => {
    vi.spyOn(aramIpc, "getAramTierList").mockResolvedValue(mockAramChampions);
    const buildSpy = vi.spyOn(aramIpc, "getAramChampionBuild").mockResolvedValue(mockAhriBuild);

    const { result, rerender } = renderHook(
      ({ isActive }: { isActive: boolean }) =>
        useAram(isActive, null, "pt_BR", { savedAramMode: "aram" }),
      { initialProps: { isActive: true } }
    );

    await waitFor(() => expect(result.current.tierLists.aram).toEqual(mockAramChampions));

    act(() => {
      result.current.handleClassicDetailFilterChange("patch", "16.22");
      result.current.selectClassicChampion(mockAramChampions[0]);
    });
    await waitFor(() => expect(buildSpy).toHaveBeenCalledWith(50, "aram", null, "global", "16.22"));

    rerender({ isActive: false });
    act(() => {
      result.current.handlePatchProtectionChange();
    });
    expect(buildSpy).toHaveBeenCalledTimes(1);

    rerender({ isActive: true });
    await waitFor(() => {
      expect(buildSpy).toHaveBeenCalledTimes(2);
      expect(buildSpy).toHaveBeenLastCalledWith(50, "aram", null, "global", null);
    });
  });

  it("resets classicRunePageIndex, classicBuildIndex, and mayhemBuildIndex on filter changes", async () => {
    vi.spyOn(aramIpc, "getAramTierList").mockResolvedValue(mockAramChampions);
    const buildSpy = vi.spyOn(aramIpc, "getAramChampionBuild").mockResolvedValue(mockAhriBuild);

    const { result } = renderHook(() =>
      useAram(true, null, "pt_BR", { savedAramMode: "aram" })
    );
    await waitFor(() => expect(result.current.tierLists.aram).toEqual(mockAramChampions));

    act(() => { result.current.selectClassicChampion(mockAramChampions[0]); });
    await waitFor(() => expect(result.current.classicBuild).toBeTruthy());

    act(() => {
      result.current.setClassicRunePageIndex(1);
      result.current.setClassicBuildIndex(1);
      result.current.setMayhemBuildIndex(2);
    });
    expect(result.current.classicRunePageIndex).toBe(1);
    expect(result.current.classicBuildIndex).toBe(1);

    act(() => { result.current.handleClassicDetailFilterChange("position", "mid"); });
    expect(result.current.classicRunePageIndex).toBe(1);
    expect(result.current.classicBuildIndex).toBe(1);

    act(() => { result.current.handleClassicDetailFilterChange("tier", "diamond_plus"); });
    expect(result.current.classicRunePageIndex).toBe(0);
    expect(result.current.classicBuildIndex).toBe(0);
    await waitFor(() => expect(buildSpy).toHaveBeenCalledTimes(2));

    act(() => {
      result.current.setClassicRunePageIndex(1);
      result.current.setClassicBuildIndex(1);
    });
    act(() => { result.current.handlePatchProtectionChange(); });
    expect(result.current.classicRunePageIndex).toBe(0);
    expect(result.current.classicBuildIndex).toBe(0);
    expect(result.current.mayhemBuildIndex).toBe(0);
    await waitFor(() => expect(buildSpy).toHaveBeenCalledTimes(3));
  });
});
