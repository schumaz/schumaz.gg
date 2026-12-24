import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { useAramBuilds } from "../useAramBuilds";
import { aramIpc } from "../../../services/ipc";
import type { AppLocale, AramMode } from "../../../types";
import { mockAhriBuild } from "../../../__tests__/mockAhriBuildFixture";
import { mockAramChampions, mockMayhemChampions } from "./aramFixtures";

describe("useAramBuilds lazy locale refetch", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("defers Classic ARAM build refetch on locale switch while inactive until tab becomes active", async () => {
    const buildSpy = vi.spyOn(aramIpc, "getAramChampionBuild").mockResolvedValue(mockAhriBuild);

    const { result, rerender } = renderHook(
      ({ isActive, locale }: { isActive: boolean; locale: AppLocale }) =>
        useAramBuilds({
          isActive,
          savedMode: "aram",
          showChooser: false,
          selectedMayhemChampion: null,
          flashKey: "D",
          locale,
        }),
      { initialProps: { isActive: true, locale: "pt_BR" as AppLocale } }
    );

    act(() => { result.current.selectClassicChampion(mockAramChampions[0]); });
    await waitFor(() => expect(buildSpy).toHaveBeenCalledTimes(1));

    rerender({ isActive: false, locale: "pt_BR" });
    rerender({ isActive: false, locale: "en_US" });
    expect(buildSpy).toHaveBeenCalledTimes(1);

    rerender({ isActive: true, locale: "en_US" });
    await waitFor(() => expect(buildSpy).toHaveBeenCalledTimes(2));
  });

  it("defers Mayhem build refetch while inactive and triggers a single fetch on active locale switch", async () => {
    const buildSpy = vi.spyOn(aramIpc, "getAramChampionBuild").mockResolvedValue(mockAhriBuild);

    const { result, rerender } = renderHook(
      ({ isActive, locale }: { isActive: boolean; locale: AppLocale }) =>
        useAramBuilds({
          isActive,
          savedMode: "aram_mayhem",
          showChooser: false,
          selectedMayhemChampion: mockMayhemChampions[1],
          flashKey: "D",
          locale,
        }),
      { initialProps: { isActive: true, locale: "pt_BR" as AppLocale } }
    );

    act(() => { result.current.setMayhemPanel("build"); });
    await waitFor(() => expect(result.current.mayhemBuildsByChampion.ahri).toEqual(mockAhriBuild));
    expect(buildSpy).toHaveBeenCalledTimes(1);

    rerender({ isActive: true, locale: "en_US" });
    await waitFor(() => expect(result.current.mayhemBuildsByChampion.ahri).toEqual(mockAhriBuild));
    expect(buildSpy).toHaveBeenCalledTimes(2);

    rerender({ isActive: false, locale: "en_US" });
    rerender({ isActive: false, locale: "pt_BR" });
    expect(buildSpy).toHaveBeenCalledTimes(2);
    expect(result.current.mayhemBuildsByChampion).toEqual({});

    rerender({ isActive: true, locale: "pt_BR" });
    await waitFor(() => expect(result.current.mayhemBuildsByChampion.ahri).toEqual(mockAhriBuild));
    expect(buildSpy).toHaveBeenCalledTimes(2);
  });

  it("defers handlePatchProtectionChange while chooser is open and scopes active refetches by savedMode", async () => {
    const buildSpy = vi.spyOn(aramIpc, "getAramChampionBuild").mockResolvedValue(mockAhriBuild);

    const { result, rerender } = renderHook(
      ({
        isActive,
        savedMode,
        showChooser,
      }: {
        isActive: boolean;
        savedMode: AramMode | null;
        showChooser: boolean;
      }) =>
        useAramBuilds({
          isActive,
          savedMode,
          showChooser,
          selectedMayhemChampion: mockMayhemChampions[1],
          flashKey: "D",
          locale: "pt_BR",
        }),
      { initialProps: { isActive: true, savedMode: "aram" as AramMode | null, showChooser: false } }
    );

    act(() => {
      result.current.selectClassicChampion(mockAramChampions[0]);
      result.current.setMayhemPanel("build");
    });
    await waitFor(() => expect(buildSpy).toHaveBeenCalledTimes(1));
    buildSpy.mockClear();

    // Chooser open (activeViewRef = false) -> must not fetch either mode immediately
    rerender({ isActive: true, savedMode: "aram", showChooser: true });
    act(() => { result.current.handlePatchProtectionChange(); });
    expect(buildSpy).not.toHaveBeenCalled();

    // Returning to Classic ARAM flushes deferred Classic build only
    rerender({ isActive: true, savedMode: "aram", showChooser: false });
    await waitFor(() => expect(buildSpy).toHaveBeenCalledTimes(1));
    expect(buildSpy).toHaveBeenCalledWith(mockAramChampions[0].id, "aram", null, "global", null);
    buildSpy.mockClear();

    // Active Classic ARAM -> patch protection refetches ONLY Classic, not Mayhem
    act(() => { result.current.handlePatchProtectionChange(); });
    await waitFor(() => expect(buildSpy).toHaveBeenCalledTimes(1));
    expect(buildSpy).toHaveBeenCalledWith(mockAramChampions[0].id, "aram", null, "global", null);
    buildSpy.mockClear();

    // Active ARAM Mayhem (build panel) -> patch protection refetches ONLY Mayhem, not Classic
    rerender({ isActive: true, savedMode: "aram_mayhem", showChooser: false });
    await waitFor(() => expect(buildSpy).toHaveBeenCalledTimes(1));
    buildSpy.mockClear();

    act(() => { result.current.handlePatchProtectionChange(); });
    await waitFor(() => expect(buildSpy).toHaveBeenCalledTimes(1));
    expect(buildSpy).toHaveBeenCalledWith(mockMayhemChampions[1].id, "aram_mayhem", null, "global", null);
  });
});
