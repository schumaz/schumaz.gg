import { useState } from "react";
import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { settingsIpc } from "../services/ipc";
import { usePreferences } from "../features/settings/usePreferences";
import { RankedTab } from "../features/ranked/RankedTab";
import { ArenaTab } from "../features/arena/ArenaTab";
import { AramTab } from "../features/aram/AramTab";
import { mockTierResponse } from "../features/ranked/__tests__/rankedFixtures";
import { mockArenaTierResponse } from "../features/arena/__tests__/arenaFixtures";
import type { AppSettings, AramChampionRank, AramMode } from "../types";

vi.mock("../services/ipc", () => ({
  settingsIpc: {
    getAppSettings: vi.fn(),
    getHardwareAccelerationStatus: vi.fn(),
    syncUserPreferences: vi.fn(),
    setLocale: vi.fn(),
    completeLanguageOnboarding: vi.fn(),
    completeFlashOnboarding: vi.fn(),
    setCloseToTray: vi.fn(),
    updateNavigationState: vi.fn(),
    setFavoriteChampions: vi.fn(),
    setHardwareAcceleration: vi.fn(),
    updateProfileAppearance: vi.fn(),
  },
  windowIpc: { restartApp: vi.fn() },
  assetsIpc: { convertAssetFileSrc: (p: string) => p, isTauriRuntime: () => false },
}));

function makeSettings(favoriteChampions: number[] = []): AppSettings {
  return {
    general: { language: "pt_BR", languageOnboardingCompleted: true, flashOnboardingCompleted: true, closeToTray: false },
    automation: {
      autoInjectRunes: true, autoInjectSpells: true, autoInjectItems: true,
      flashKey: "D", patch48hProtection: true, autoMarkDailyMissionsRead: false, language: "pt_BR",
    },
    profileAppearance: { profileBlurPercent: 10, wallpaperVisible: true },
    graphics: { hardwareAcceleration: true },
    window: { windowWidth: 1280, windowHeight: 720, windowX: null, windowY: null, windowMaximized: false, windowMonitor: null },
    navigation: {
      savedAramMode: null, profileMatchModeFilter: "all", aramMayhemLastChampion: null,
      rankedFilterRegion: "global", rankedFilterTier: "emerald_plus", rankedFilterLane: "all",
      rankedFilterPatch: null, rankedChampionTierFilter: "all", arenaFilterPatch: null,
      arenaChampionTierFilter: "all", lastSummonerId: null, favoriteChampions,
    },
  };
}

const mockAramChamps: AramChampionRank[] = [
  { id: 103, key: "ahri", name: "Ahri", icon_url: "https://ddragon.leagueoflegends.com/cdn/16.22.1/img/champion/Ahri.png", tier: 0, rank: 1, win_rate: 54.2, pick_rate: 9.1 },
  { id: 50, key: "swain", name: "Swain", icon_url: "https://ddragon.leagueoflegends.com/cdn/16.22.1/img/champion/Swain.png", tier: 1, rank: 2, win_rate: 52.8, pick_rate: 5.4 },
];

function ControlledAramFavorites({ mode }: { mode: AramMode }) {
  const [favs, setFavs] = useState<number[]>([]);
  const toggle = (id: number) => setFavs((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  const onSelectClassic = vi.fn();
  const onSelectMayhem = vi.fn();
  return (
    <AramTab
      isActive={true}
      mode={{ savedMode: mode, showChooser: false, onSelectMode: vi.fn() }}
      tierList={{ lists: { [mode]: mockAramChamps }, loading: {}, errors: {}, onRetry: vi.fn() }}
      classic={{ onSelectChampion: onSelectClassic }}
      mayhem={{ selectedChampionKey: null, onSelectChampion: onSelectMayhem, augmentsByChampion: {}, augmentsLoading: false, augmentsError: null, onRetryAugments: vi.fn() }}
      favoriteChampionIds={new Set(favs)}
      onToggleFavoriteChampion={toggle}
    />
  );
}

describe("Tier List Favorites (FEAT-04.2)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(settingsIpc.getAppSettings).mockResolvedValue(makeSettings([103]));
    vi.mocked(settingsIpc.getHardwareAccelerationStatus).mockResolvedValue({ enabled: true, active_at_startup: true });
    vi.mocked(settingsIpc.setFavoriteChampions).mockImplementation(async (ids) => makeSettings(ids));
  });

  it("hydrates, toggles, resets favorites in usePreferences and drops out-of-order responses", async () => {
    let resolveFirst!: (v: AppSettings) => void;
    let resolveSecond!: (v: AppSettings) => void;
    vi.mocked(settingsIpc.setFavoriteChampions)
      .mockReturnValueOnce(new Promise((r) => { resolveFirst = r; }))
      .mockReturnValueOnce(new Promise((r) => { resolveSecond = r; }))
      .mockResolvedValueOnce(makeSettings([]));

    const { result } = renderHook(() => usePreferences());
    await waitFor(() => expect(result.current.favoriteChampions).toEqual([103]));

    act(() => {
      result.current.toggleFavoriteChampion(1);
      result.current.toggleFavoriteChampion(145);
    });
    expect(result.current.favoriteChampions).toEqual([1, 103, 145]);

    await act(async () => {
      resolveSecond(makeSettings([1, 103, 145]));
      resolveFirst(makeSettings([1, 103]));
      await Promise.resolve();
    });
    expect(result.current.favoriteChampions).toEqual([1, 103, 145]);

    await act(async () => {
      result.current.resetFavoriteChampions();
      await Promise.resolve();
    });
    expect(result.current.favoriteChampions).toEqual([]);
    expect(settingsIpc.setFavoriteChampions).toHaveBeenLastCalledWith([]);
  });

  it("toggles star without selecting champion and filters Ranked & Arena by Favorites", () => {
    const onSelectRanked = vi.fn();
    function RankedHarness() {
      const [favs, setFavs] = useState<number[]>([]);
      return (
        <RankedTab
          isActive={true}
          filters={{ region: "global", tier: "emerald_plus", lane: "all", patch: null }}
          tierData={mockTierResponse}
          tierLoading={false}
          tierError={null}
          selectedChampion={null}
          championBuild={null}
          buildLoading={false}
          buildError={null}
          orderedSpells={[]}
          selectedRunePageIndex={0}
          selectedBuildIndex={0}
          onTierListFilterChange={vi.fn()}
          onDetailFilterChange={vi.fn()}
          onSelectChampion={onSelectRanked}
          onBackToTierList={vi.fn()}
          onRetryTierList={vi.fn()}
          onRetryBuild={vi.fn()}
          onSelectRunePage={vi.fn()}
          onSelectBuild={vi.fn()}
          favoriteChampionIds={new Set(favs)}
          onToggleFavoriteChampion={(id) => setFavs((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))}
        />
      );
    }

    const { unmount } = render(<RankedHarness />);
    const ahriStar = screen.getByTestId("ranked-fav-mid-ahri");
    const ahriRowMain = screen.getByTestId("ranked-champ-mid-ahri");
    expect(ahriStar.compareDocumentPosition(ahriRowMain) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(ahriStar).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(ahriStar);
    expect(ahriStar).toHaveAttribute("aria-pressed", "true");
    expect(onSelectRanked).not.toHaveBeenCalled();

    const favFilter = screen.getByTestId("ranked-favorites-filter");
    expect(favFilter).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(favFilter);
    expect(favFilter).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("ranked-champ-mid-ahri")).toBeInTheDocument();
    expect(screen.queryByTestId("ranked-champ-top-malphite")).not.toBeInTheDocument();
    unmount();

    const onSelectArena = vi.fn();
    function ArenaHarness() {
      const [favs, setFavs] = useState<number[]>([]);
      return (
        <ArenaTab
          isActive={true}
          filters={{ patch: null }}
          tierData={mockArenaTierResponse}
          tierLoading={false}
          tierError={null}
          selectedChampion={null}
          championBuild={null}
          buildLoading={false}
          buildError={null}
          selectedBuildIndex={0}
          onPatchChange={vi.fn()}
          onDetailFilterChange={vi.fn()}
          onSelectChampion={onSelectArena}
          onSelectSynergyChampion={vi.fn()}
          onBackToTierList={vi.fn()}
          onRetryTierList={vi.fn()}
          onRetryBuild={vi.fn()}
          onSelectBuild={vi.fn()}
          favoriteChampionIds={new Set(favs)}
          onToggleFavoriteChampion={(id) => setFavs((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))}
        />
      );
    }

    render(<ArenaHarness />);
    const luluStar = screen.getByTestId("arena-fav-lulu");
    const luluRowMain = screen.getByTestId("arena-champ-lulu");
    expect(luluStar.compareDocumentPosition(luluRowMain) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(luluStar);
    expect(onSelectArena).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("arena-favorites-filter"));
    expect(screen.getByTestId("arena-champ-lulu")).toBeInTheDocument();
    expect(screen.queryByTestId("arena-champ-masteryi")).not.toBeInTheDocument();
  });

  it("supports Favorites star toggle and filter pill in ARAM Classic and ARAM Mayhem", () => {
    const { unmount } = render(<ControlledAramFavorites mode="aram" />);
    fireEvent.click(screen.getByTestId("aram-classic-favorites-filter"));
    expect(screen.getByText(/Nenhum campeão favoritado ainda/i)).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("aram-classic-favorites-filter"));

    const classicStar = screen.getByTestId("aram-classic-fav-swain");
    const classicRowMain = screen.getByTestId("aram-classic-champ-swain");
    expect(classicStar.compareDocumentPosition(classicRowMain) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(classicStar);
    expect(classicStar).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByTestId("aram-classic-favorites-filter"));
    expect(screen.getByTestId("aram-classic-champ-swain")).toBeInTheDocument();
    expect(screen.queryByTestId("aram-classic-champ-ahri")).not.toBeInTheDocument();
    unmount();

    render(<ControlledAramFavorites mode="aram_mayhem" />);
    const mayhemStar = screen.getByTestId("mayhem-fav-ahri");
    const mayhemRowMain = screen.getByTestId("mayhem-champ-ahri");
    expect(mayhemStar.compareDocumentPosition(mayhemRowMain) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(mayhemStar);
    expect(mayhemStar).toHaveAttribute("aria-pressed", "true");
    const mayhemFilter = screen.getByTestId("aram-mayhem-favorites-filter");
    fireEvent.click(mayhemFilter);
    expect(mayhemFilter).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("mayhem-champ-ahri")).toBeInTheDocument();
    expect(screen.queryByTestId("mayhem-champ-swain")).not.toBeInTheDocument();
  });
});
