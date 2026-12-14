import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import { RankedTab } from "../RankedTab";
import {
  mockAhriBuild,
  mockRankedChampions,
  mockTierResponse,
} from "./rankedFixtures";

describe("RankedTab Detail & Loading States", () => {
  it("renders read-only consultation build screen inside Ranked tab when a champion is selected", () => {
    const onBackToTierList = vi.fn();
    const onDetailFilterChange = vi.fn();
    const onSelectMatchupChampion = vi.fn();
    const onSelectSpellPair = vi.fn();

    render(
      <RankedTab
        isActive={true}
        filters={{ region: "global", tier: "emerald_plus", lane: "mid", patch: null }}
        tierData={mockTierResponse}
        tierLoading={false}
        tierError={null}
        selectedChampion={mockRankedChampions[2]}
        championBuild={mockAhriBuild}
        buildLoading={false}
        buildError={null}
        orderedSpells={mockAhriBuild.spells}
        selectedSpellPairIndex={0}
        selectedRunePageIndex={0}
        selectedBuildIndex={0}
        onTierListFilterChange={vi.fn()}
        onDetailFilterChange={onDetailFilterChange}
        onSelectChampion={vi.fn()}
        onBackToTierList={onBackToTierList}
        onRetryTierList={vi.fn()}
        onRetryBuild={vi.fn()}
        onSelectSpellPair={onSelectSpellPair}
        onSelectRunePage={vi.fn()}
        onSelectBuild={vi.fn()}
        onSelectMatchupChampion={onSelectMatchupChampion}
      />
    );

    const view = screen.getByTestId("view-ranked");
    expect(within(view).getByTestId("ranked-champion-detail")).toBeInTheDocument();
    expect(within(view).getByTestId("champ-hero")).toBeInTheDocument();
    expect(within(view).getByTestId("runes-tree")).toBeInTheDocument();
    expect(within(view).getByTestId("spells-card")).toBeInTheDocument();
    expect(within(view).getByTestId("lane-matchups-trigger")).toBeInTheDocument();
    expect(screen.queryByTestId("lane-matchups-popover")).not.toBeInTheDocument();
    fireEvent.click(within(view).getByTestId("lane-matchups-trigger"));
    expect(screen.getByTestId("lane-matchups-card")).toBeInTheDocument();
    expect(screen.getByTestId("lane-matchup-row-245").tagName).toBe("BUTTON");
    fireEvent.click(screen.getByTestId("lane-matchup-row-245"));
    expect(onSelectMatchupChampion).toHaveBeenCalledWith(245);
    expect(screen.queryByTestId("lane-matchups-popover")).not.toBeInTheDocument();

    expect(within(view).getByTestId("skill-order-trigger")).toBeInTheDocument();
    expect(within(view).getByTestId("skill-priority-chain")).toHaveTextContent(/Q.*>.*W.*>.*E/);
    expect(screen.queryByTestId("skill-order-popover")).not.toBeInTheDocument();
    fireEvent.click(within(view).getByTestId("skill-order-trigger"));
    expect(screen.getByTestId("skill-order-card")).toBeInTheDocument();
    expect(within(view).getByTestId("item-blocks")).toBeInTheDocument();

    expect(within(view).getByTestId("spell-pair-selector")).toHaveAttribute(
      "aria-label",
      "Combinações de Feitiços"
    );
    expect(within(view).queryByText("Opções")).not.toBeInTheDocument();
    expect(within(view).queryByTestId("invert-spells-btn")).not.toBeInTheDocument();
    expect(within(view).queryByTestId("spell-pair-info-0")).not.toBeInTheDocument();
    expect(within(view).queryByTestId("spell-pair-info-1")).not.toBeInTheDocument();

    const pair0 = within(view).getByTestId("spell-pair-btn-0");
    const pair1 = within(view).getByTestId("spell-pair-btn-1");
    expect(pair0.tagName).toBe("BUTTON");
    expect(pair0).toHaveClass("spell-pair-card", "active");
    expect(pair0).toHaveAttribute("aria-pressed", "true");
    expect(within(pair0).getByText("D")).toBeInTheDocument();
    expect(within(pair0).getByText("F")).toBeInTheDocument();
    expect(pair1.tagName).toBe("BUTTON");
    expect(pair1).toHaveClass("spell-pair-card");
    expect(pair1).not.toHaveClass("active");
    expect(pair1).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(pair1);
    expect(onSelectSpellPair).toHaveBeenCalledWith(1);

    const readonlySwap = within(view).getByTestId("invert-spells-readonly");
    expect(readonlySwap.tagName).toBe("SPAN");
    expect(readonlySwap).toHaveAttribute("aria-disabled", "true");
    expect(within(view).getByText("Build Recomendada")).toBeInTheDocument();
    expect(within(view).queryByText("Build na Loja")).not.toBeInTheDocument();

    fireEvent.click(within(view).getByTestId("ranked-back-btn"));
    expect(onBackToTierList).toHaveBeenCalledTimes(1);
  });

  it("renders interactive loading indicators for initial tier list, in-place reload, and champion build", () => {
    const baseProps = {
      isActive: true,
      filters: { lane: "all" as const, tier: "emerald_plus", region: "global", patch: "16.22" },
      tierError: null,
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
    };

    const { rerender } = render(
      <RankedTab
        {...baseProps}
        tierData={null}
        tierLoading={true}
        selectedChampion={null}
        championBuild={null}
        buildLoading={false}
      />
    );

    expect(screen.getByTestId("ranked-tierlist-loading")).toHaveTextContent(
      /Carregando tier list ranqueada/i
    );
    expect(screen.getByTestId("ranked-tierlist-loading-dots").querySelectorAll(".loading-dot")).toHaveLength(3);
    expect(screen.getByTestId("ranked-tierlist-skeleton")).toHaveAttribute("aria-hidden", "true");
    expect(screen.queryByTestId("ranked-loading-bar")).not.toBeInTheDocument();

    rerender(
      <RankedTab
        {...baseProps}
        tierData={mockTierResponse}
        tierLoading={true}
        selectedChampion={null}
        championBuild={null}
        buildLoading={false}
      />
    );

    expect(screen.getByTestId("ranked-loading-bar")).toHaveAttribute("role", "progressbar");
    expect(screen.getByTestId("ranked-tierlist-scroll")).toBeInTheDocument();

    rerender(
      <RankedTab
        {...baseProps}
        tierData={mockTierResponse}
        tierLoading={false}
        selectedChampion={mockRankedChampions[2]}
        championBuild={null}
        buildLoading={true}
      />
    );

    expect(screen.getByTestId("ranked-build-loading")).toHaveTextContent(
      /Carregando runas e build de Ahri/i
    );
    expect(screen.getByTestId("ranked-build-loading-dots").querySelectorAll(".loading-dot")).toHaveLength(3);
  });
});
