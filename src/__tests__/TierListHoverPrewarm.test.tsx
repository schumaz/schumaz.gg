import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { buildIpc } from "../services/ipc";
import {
  HOVER_PREWARM_DWELL_MS,
  HOVER_PREWARM_SCROLL_COOLDOWN_MS,
  clearHoverBuildPrewarmCache,
} from "../hooks/useHoverBuildPrewarm";
import { RankedTab } from "../features/ranked/RankedTab";
import { mockTierResponse } from "../features/ranked/__tests__/rankedFixtures";
import { ArenaTab } from "../features/arena/ArenaTab";
import { mockArenaTierResponse } from "../features/arena/__tests__/arenaFixtures";
import { AramClassicView } from "../features/aram/AramClassicView";
import { AramMayhemChampionsCol } from "../features/aram/AramMayhemChampionsCol";
import {
  mockAramChampions,
  mockMayhemChampions,
} from "../features/aram/__tests__/aramFixtures";

describe("Tier List hover-intent build pre-warm wiring", () => {
  let prewarmSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.useFakeTimers();
    clearHoverBuildPrewarmCache();
    window.localStorage.clear();
    prewarmSpy = vi
      .spyOn(buildIpc, "prewarmCachedBuildFromDisk")
      .mockResolvedValue(undefined);
  });

  afterEach(() => {
    prewarmSpy.mockRestore();
    clearHoverBuildPrewarmCache();
    vi.useRealTimers();
  });

  it("wires RankedTab hover pre-warm with lane, elo tier, region, patch and ignores favorite star hover", () => {
    const baseProps = {
      isActive: true,
      tierData: mockTierResponse,
      tierLoading: false,
      tierError: null,
      selectedChampion: null,
      championBuild: null,
      buildLoading: false,
      buildError: null,
      orderedSpells: [],
      selectedRunePageIndex: 0,
      selectedBuildIndex: 0,
      onTierListFilterChange: vi.fn(),
      onDetailFilterChange: vi.fn(),
      onSelectChampion: vi.fn(),
      onBackToTierList: vi.fn(),
      onRetryTierList: vi.fn(),
      onRetryBuild: vi.fn(),
      onSelectRunePage: vi.fn(),
      onSelectBuild: vi.fn(),
      onToggleFavoriteChampion: vi.fn(),
    };

    const { rerender } = render(
      <RankedTab
        {...baseProps}
        filters={{ region: "kr", tier: "diamond_plus", lane: "all", patch: "16.22" }}
      />
    );

    // Hovering the favorite star must not trigger build pre-warm.
    fireEvent.mouseEnter(screen.getByTestId("ranked-fav-mid-ahri"));
    act(() => {
      vi.advanceTimersByTime(HOVER_PREWARM_DWELL_MS);
    });
    expect(prewarmSpy).not.toHaveBeenCalled();

    // Hovering the main row forwards exact queue, lane, elo tier, region, and patch.
    fireEvent.mouseEnter(screen.getByTestId("ranked-champ-mid-ahri"));
    act(() => {
      vi.advanceTimersByTime(HOVER_PREWARM_DWELL_MS);
    });
    expect(prewarmSpy).toHaveBeenCalledTimes(1);
    expect(prewarmSpy).toHaveBeenCalledWith(103, 420, "mid", "diamond_plus", "kr", "16.22");

    // Updating filters updates ref-backed hover target without stale closures.
    rerender(
      <RankedTab
        {...baseProps}
        filters={{ region: "br", tier: "master_plus", lane: "all", patch: null }}
      />
    );
    fireEvent.mouseEnter(screen.getByTestId("ranked-champ-top-malphite"));
    act(() => {
      vi.advanceTimersByTime(HOVER_PREWARM_DWELL_MS);
    });
    expect(prewarmSpy).toHaveBeenCalledTimes(2);
    expect(prewarmSpy).toHaveBeenLastCalledWith(54, 420, "top", "master_plus", "br", null);
  });

  it("wires ArenaTab hover pre-warm with patch and cancels on mouseLeave", () => {
    render(
      <ArenaTab
        isActive={true}
        filters={{ patch: "16.21" }}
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
        onSelectChampion={vi.fn()}
        onSelectSynergyChampion={vi.fn()}
        onBackToTierList={vi.fn()}
        onRetryTierList={vi.fn()}
        onRetryBuild={vi.fn()}
        onSelectBuild={vi.fn()}
      />
    );

    const row = screen.getByTestId("arena-champ-masteryi");
    fireEvent.mouseEnter(row);
    act(() => {
      vi.advanceTimersByTime(100);
    });
    fireEvent.mouseLeave(row);
    act(() => {
      vi.advanceTimersByTime(HOVER_PREWARM_DWELL_MS);
    });
    expect(prewarmSpy).not.toHaveBeenCalled();

    fireEvent.mouseEnter(row);
    act(() => {
      vi.advanceTimersByTime(HOVER_PREWARM_DWELL_MS);
    });
    expect(prewarmSpy).toHaveBeenCalledTimes(1);
    expect(prewarmSpy).toHaveBeenCalledWith(11, 1700, null, null, null, "16.21");
  });

  it("wires AramClassicView hover pre-warm and cancels on scroll", () => {
    render(
      <AramClassicView
        currentChampions={mockAramChampions}
        filteredAramChampions={mockAramChampions}
        isLoadingList={false}
        listError={null}
        aramSearch=""
        onSearchChange={vi.fn()}
        onRetryTierList={vi.fn()}
      />
    );

    const row = screen.getByTestId("aram-classic-champ-swain");
    const list = screen.getByTestId("aram-classic-list");

    fireEvent.mouseEnter(row);
    act(() => {
      vi.advanceTimersByTime(100);
    });
    fireEvent.scroll(list);
    act(() => {
      vi.advanceTimersByTime(HOVER_PREWARM_DWELL_MS);
    });
    expect(prewarmSpy).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(HOVER_PREWARM_SCROLL_COOLDOWN_MS);
    });
    fireEvent.mouseEnter(row);
    act(() => {
      vi.advanceTimersByTime(HOVER_PREWARM_DWELL_MS);
    });
    expect(prewarmSpy).toHaveBeenCalledTimes(1);
    expect(prewarmSpy).toHaveBeenCalledWith(50, 450, null, null, "global", null);
  });

  it("wires AramMayhemChampionsCol hover pre-warm and cancels on scroll", () => {
    render(
      <AramMayhemChampionsCol
        currentChampions={mockMayhemChampions}
        filteredMayhemChampions={mockMayhemChampions}
        isLoadingList={false}
        listError={null}
        mayhemChampSearch=""
        onMayhemChampSearchChange={vi.fn()}
        selectedChampionKey={null}
        onSelectChampion={vi.fn()}
        onRetryTierList={vi.fn()}
      />
    );

    const row = screen.getByTestId("mayhem-champ-twistedfate");
    const list = screen.getByTestId("aram-mayhem-champions-list");

    fireEvent.mouseEnter(row);
    fireEvent.scroll(list);
    act(() => {
      vi.advanceTimersByTime(HOVER_PREWARM_DWELL_MS);
    });
    expect(prewarmSpy).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(HOVER_PREWARM_SCROLL_COOLDOWN_MS);
    });
    fireEvent.mouseEnter(row);
    act(() => {
      vi.advanceTimersByTime(HOVER_PREWARM_DWELL_MS);
    });
    expect(prewarmSpy).toHaveBeenCalledTimes(1);
    expect(prewarmSpy).toHaveBeenCalledWith(4, 2400, null, null, "global", null);
  });
});
