import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ChampSelectTab } from "../features/champ-select/ChampSelectTab";
import { RankedChampionDetail } from "../features/ranked/RankedChampionDetail";
import { ArenaChampionDetail } from "../features/arena/ArenaChampionDetail";
import { AramClassicChampionDetail } from "../features/aram/AramClassicChampionDetail";
import { AramMayhemView } from "../features/aram/AramMayhemView";
import { mockTierResponse } from "../features/ranked/__tests__/rankedFixtures";
import { mockArenaTierResponse } from "../features/arena/__tests__/arenaFixtures";
import { mockAhriBuild } from "./appTestFixtures";
import type { AramChampionRank } from "../types";

const mockAramChamps: AramChampionRank[] = [
  { id: 103, key: "ahri", name: "Ahri", icon_url: "https://ddragon.leagueoflegends.com/cdn/16.22.1/img/champion/Ahri.png", tier: 0, rank: 1, win_rate: 54.2, pick_rate: 9.1 },
  { id: 50, key: "swain", name: "Swain", icon_url: "https://ddragon.leagueoflegends.com/cdn/16.22.1/img/champion/Swain.png", tier: 1, rank: 2, win_rate: 52.8, pick_rate: 5.4 },
];

describe("Champion detail & Champ Select favorite star", () => {
  it("toggles favorite star in Champ Select, Ranked, Arena, ARAM Classic, and ARAM Mayhem detail headers", () => {
    const onToggle = vi.fn();

    const { unmount: unmountCs } = render(
      <ChampSelectTab
        isActive={true}
        build={mockAhriBuild}
        champSelect={null}
        summoner={null}
        loading={false}
        errorMsg={null}
        orderedSpells={[]}
        flashKey="D"
        selectedSpellPairIndex={0}
        selectedRunePageIndex={0}
        selectedBuildIndex={0}
        onFilterChange={vi.fn()}
        onSelectRunePage={vi.fn()}
        onInvertSpells={vi.fn()}
        onSelectSpellPair={vi.fn()}
        onSelectBuild={vi.fn()}
        isFavorite={false}
        onToggleFavorite={onToggle}
      />
    );
    const csStar = screen.getByTestId("champ-hero-favorite-btn");
    expect(csStar).toHaveClass("is-hero");
    expect(csStar).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(csStar);
    expect(onToggle).toHaveBeenCalledTimes(1);
    unmountCs();

    const { unmount: unmountRanked } = render(
      <RankedChampionDetail
        selectedChampion={mockTierResponse.champions[0]}
        championBuild={mockAhriBuild}
        buildLoading={false}
        buildError={null}
        detailStatusTag="OP · #1"
        orderedSpells={[]}
        selectedRunePageIndex={0}
        selectedBuildIndex={0}
        onDetailFilterChange={vi.fn()}
        onBackToTierList={vi.fn()}
        onRetryBuild={vi.fn()}
        onSelectRunePage={vi.fn()}
        onSelectBuild={vi.fn()}
        isFavorite={true}
        onToggleFavorite={onToggle}
      />
    );
    expect(screen.getByTestId("champ-hero-favorite-btn")).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByTestId("champ-hero-favorite-btn"));
    expect(onToggle).toHaveBeenCalledTimes(2);
    unmountRanked();

    const { unmount: unmountArena } = render(
      <ArenaChampionDetail
        selectedChampion={mockArenaTierResponse.champions[0]}
        championBuild={mockAhriBuild}
        buildLoading={false}
        buildError={null}
        detailStatusTag="OP · #1 Arena"
        selectedBuildIndex={0}
        onDetailFilterChange={vi.fn()}
        onBackToTierList={vi.fn()}
        onRetryBuild={vi.fn()}
        onSelectBuild={vi.fn()}
        onSelectSynergyChampion={vi.fn()}
        isFavorite={false}
        onToggleFavorite={onToggle}
      />
    );
    fireEvent.click(screen.getByTestId("champ-hero-favorite-btn"));
    expect(onToggle).toHaveBeenCalledTimes(3);
    unmountArena();

    const { unmount: unmountAram } = render(
      <AramClassicChampionDetail
        selectedChampion={mockAramChamps[0]}
        championBuild={mockAhriBuild}
        buildLoading={false}
        buildError={null}
        detailStatusTag="OP · #1 ARAM"
        orderedSpells={[]}
        selectedRunePageIndex={0}
        selectedBuildIndex={0}
        onDetailFilterChange={vi.fn()}
        onBackToTierList={vi.fn()}
        onRetryBuild={vi.fn()}
        onSelectRunePage={vi.fn()}
        onSelectBuild={vi.fn()}
        isFavorite={false}
        onToggleFavorite={onToggle}
      />
    );
    fireEvent.click(screen.getByTestId("champ-hero-favorite-btn"));
    expect(onToggle).toHaveBeenCalledTimes(4);
    unmountAram();

    render(
      <AramMayhemView
        currentChampions={mockAramChamps}
        filteredMayhemChampions={mockAramChamps}
        isLoadingList={false}
        listError={null}
        mayhemChampSearch=""
        onMayhemChampSearchChange={vi.fn()}
        selectedChampionKey="ahri"
        selectedChampion={mockAramChamps[0]}
        onSelectChampion={vi.fn()}
        onRetryTierList={vi.fn()}
        rarityFilter="all"
        onSelectRarityFilter={vi.fn()}
        augmentSearch=""
        onAugmentSearchChange={vi.fn()}
        augmentsLoading={false}
        augmentsError={null}
        currentAugments={[]}
        onRetryAugments={vi.fn()}
        favoriteChampionIds={new Set([103])}
        onToggleFavoriteChampion={onToggle}
      />
    );
    const mayhemHeroStar = screen.getByTestId("mayhem-hero-favorite-btn");
    expect(mayhemHeroStar).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(mayhemHeroStar);
    expect(onToggle).toHaveBeenLastCalledWith(103);
  });

  it("renders interactive favorite star on Ranked loading fallback header", () => {
    const onToggle = vi.fn();
    render(
      <RankedChampionDetail
        selectedChampion={mockTierResponse.champions[0]}
        championBuild={null}
        buildLoading={true}
        buildError={null}
        detailStatusTag="OP · #1"
        orderedSpells={[]}
        selectedRunePageIndex={0}
        selectedBuildIndex={0}
        onDetailFilterChange={vi.fn()}
        onBackToTierList={vi.fn()}
        onRetryBuild={vi.fn()}
        onSelectRunePage={vi.fn()}
        onSelectBuild={vi.fn()}
        isFavorite={false}
        onToggleFavorite={onToggle}
      />
    );
    const fallbackStar = screen.getByTestId("champ-detail-favorite-btn");
    expect(fallbackStar).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(fallbackStar);
    expect(onToggle).toHaveBeenCalledTimes(1);
  });
});
