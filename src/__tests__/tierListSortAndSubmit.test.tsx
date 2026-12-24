import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { RankedTab } from "../features/ranked/RankedTab";
import { ArenaTab } from "../features/arena/ArenaTab";
import { ControlledClassicAramTab } from "../features/aram/__tests__/aramTestHarnesses";
import { mockRankedChampions, mockTierResponse } from "../features/ranked/__tests__/rankedFixtures";
import { mockArenaChampions, mockArenaTierResponse } from "../features/arena/__tests__/arenaFixtures";
import { mockAramChampions } from "../features/aram/__tests__/aramFixtures";
import { compareMetricDesc } from "../components/ui/championTier";
import { getChampionTierFilterOptions, getTierListSortOptions } from "../components/ui/filterOptions";
import { translate } from "../i18n";

describe("Tier list sorting, ARAM tier filter, and Enter submit", () => {
  it("sorts Ranked flat by metric, highlights active stat pill, and opens first visible champion on Enter", () => {
    const onSelectChampion = vi.fn();

    render(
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
        onSelectChampion={onSelectChampion}
        onBackToTierList={vi.fn()}
        onRetryTierList={vi.fn()}
        onRetryBuild={vi.fn()}
        onSelectRunePage={vi.fn()}
        onSelectBuild={vi.fn()}
      />
    );

    expect(screen.getByTestId("ranked-all-lanes-list")).toBeInTheDocument();
    expect(screen.queryByTestId("ranked-flat-sorted-list")).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("ranked-filter-sort"));
    fireEvent.click(
      within(screen.getByRole("listbox", { name: "Ordenar:" })).getByRole("option", {
        name: "Taxa de Escolha (PR)",
      })
    );

    const flatList = screen.getByTestId("ranked-flat-sorted-list");
    const rows = within(flatList).getAllByRole("button");
    expect(rows.map((el) => el.getAttribute("data-testid"))).toEqual([
      "ranked-champ-mid-ahri",
      "ranked-champ-top-malphite",
      "ranked-champ-top-garen",
      "ranked-champ-mid-ekko",
      "ranked-champ-jungle-ekko",
    ]);
    expect(within(rows[0]).getByText("#1")).toBeInTheDocument();
    expect(within(rows[0]).getByText("PR").closest(".stat-pill")).toHaveClass("is-sort-active");

    const searchInput = screen.getByLabelText("Buscar campeão na Ranqueada");
    fireEvent.keyDown(searchInput, { key: "Enter" });
    expect(onSelectChampion).toHaveBeenLastCalledWith(mockRankedChampions[2]);

    fireEvent.change(searchInput, { target: { value: "malph" } });
    fireEvent.keyDown(searchInput, { key: "Enter" });
    expect(onSelectChampion).toHaveBeenLastCalledWith(mockRankedChampions[1]);
  });

  it("sorts Arena flat by Ban Rate / 1st Place and opens first visible champion on Enter", () => {
    const onSelectChampion = vi.fn();

    render(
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
        onSelectChampion={onSelectChampion}
        onSelectSynergyChampion={vi.fn()}
        onBackToTierList={vi.fn()}
        onRetryTierList={vi.fn()}
        onRetryBuild={vi.fn()}
        onSelectBuild={vi.fn()}
      />
    );

    expect(screen.getByTestId("arena-tier-groups")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("arena-filter-sort"));
    fireEvent.click(
      within(screen.getByRole("listbox", { name: "Ordenar:" })).getByRole("option", {
        name: "Taxa de Banimento (BR)",
      })
    );

    const flatList = screen.getByTestId("arena-flat-sorted-list");
    const rows = within(flatList).getAllByRole("button");
    expect(rows.map((el) => el.getAttribute("data-testid"))).toEqual([
      "arena-champ-yuumi",
      "arena-champ-masteryi",
      "arena-champ-volibear",
      "arena-champ-lulu",
    ]);
    expect(within(rows[0]).getByText("BR").closest(".stat-pill")).toHaveClass("is-sort-active");

    const searchInput = screen.getByLabelText("Buscar campeão na Arena");
    fireEvent.keyDown(searchInput, { key: "Enter" });
    expect(onSelectChampion).toHaveBeenLastCalledWith(mockArenaChampions[3]);

    fireEvent.change(searchInput, { target: { value: "lulu" } });
    fireEvent.keyDown(searchInput, { key: "Enter" });
    expect(onSelectChampion).toHaveBeenLastCalledWith(mockArenaChampions[2]);
  });

  it("filters ARAM Classic by Tier, sorts by Pick Rate, handles empty tier state, and submits on Enter", () => {
    const onSelectChampion = vi.fn();
    render(<ControlledClassicAramTab onSelectChampion={onSelectChampion} />);

    fireEvent.click(screen.getByTestId("aram-filter-champ-tier"));
    fireEvent.click(
      within(screen.getByRole("listbox", { name: "Tier:" })).getByRole("option", {
        name: "Tier 1",
      })
    );
    expect(screen.getByTestId("aram-classic-champ-missfortune")).toBeInTheDocument();
    expect(screen.queryByTestId("aram-classic-champ-swain")).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("aram-filter-champ-tier"));
    fireEvent.click(
      within(screen.getByRole("listbox", { name: "Tier:" })).getByRole("option", {
        name: "Tier 4",
      })
    );
    expect(screen.getByText("Nenhum campeão encontrado para o tier selecionado.")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("aram-filter-champ-tier"));
    fireEvent.click(
      within(screen.getByRole("listbox", { name: "Tier:" })).getByRole("option", {
        name: "Todos",
      })
    );

    fireEvent.click(screen.getByTestId("aram-filter-sort"));
    fireEvent.click(
      within(screen.getByRole("listbox", { name: "Ordenar:" })).getByRole("option", {
        name: "Taxa de Escolha (PR)",
      })
    );

    const list = screen.getByTestId("aram-classic-list");
    const rows = within(list).getAllByRole("button");
    expect(rows.map((el) => el.getAttribute("data-testid"))).toEqual([
      "aram-classic-champ-missfortune",
      "aram-classic-champ-swain",
    ]);
    expect(within(rows[0]).getByText("#1")).toBeInTheDocument();
    expect(within(rows[0]).getByText("PR").closest(".stat-pill")).toHaveClass("is-sort-active");

    fireEvent.keyDown(screen.getByLabelText("Buscar campeão no ARAM"), { key: "Enter" });
    expect(onSelectChampion).toHaveBeenLastCalledWith(mockAramChampions[1]);
  });

  it("places missing metrics last and exposes localized filter/sort options in PT-BR and EN-US", () => {
    expect([null, 50, undefined, 55].sort(compareMetricDesc)).toEqual([55, 50, null, undefined]);

    const tEn = (key: Parameters<typeof translate>[1], params?: Parameters<typeof translate>[2]) =>
      translate("en_US", key, params);

    expect(getChampionTierFilterOptions(tEn, "arenaTab.allTiers")[0].label).toBe("All");
    expect(getTierListSortOptions("ranked", tEn).map((o) => o.value)).toEqual([
      "default",
      "win_rate",
      "pick_rate",
      "ban_rate",
    ]);
    expect(getTierListSortOptions("arena", tEn).map((o) => o.value)).toEqual([
      "default",
      "win_rate",
      "first_place_rate",
      "pick_rate",
      "ban_rate",
    ]);
    expect(getTierListSortOptions("aram", tEn).map((o) => o.value)).toEqual([
      "default",
      "win_rate",
      "pick_rate",
    ]);
  });
});
