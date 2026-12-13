import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import { ChampSelectTab } from "../features/champ-select/ChampSelectTab";
import { ProfileTab } from "../features/profile/ProfileTab";
import { RankedChampionDetail } from "../features/ranked/RankedChampionDetail";
import { ArenaChampionDetail } from "../features/arena/ArenaChampionDetail";
import { AramClassicChampionDetail } from "../features/aram/AramClassicChampionDetail";
import { mockAhriBuild } from "./mockAhriBuildFixture";
import { mockProfile, mockSummoner } from "../features/profile/__tests__/profileFixtures";
import { mockRankedChampions } from "../features/ranked/__tests__/rankedFixtures";
import { mockArenaChampions, mockArenaMasterYiBuild } from "../features/arena/__tests__/arenaFixtures";
import { mockAramChampions } from "../features/aram/__tests__/aramFixtures";

describe("MED-06.1 InlineErrorAlert on already-loaded screens", () => {
  it("renders discrete inline alert in ChampSelectTab when errorMsg occurs with a build already loaded", () => {
    const baseProps = {
      isActive: true,
      build: mockAhriBuild,
      champSelect: null,
      summoner: mockSummoner,
      loading: false,
      orderedSpells: mockAhriBuild.spells ?? [],
      flashKey: "D" as const,
      selectedSpellPairIndex: 0,
      selectedRunePageIndex: 0,
      selectedBuildIndex: 0,
      onFilterChange: vi.fn(),
      onSelectRunePage: vi.fn(),
      onInvertSpells: vi.fn(),
      onSelectSpellPair: vi.fn(),
      onSelectBuild: vi.fn(),
    };

    const { rerender } = render(<ChampSelectTab {...baseProps} errorMsg={null} />);
    expect(screen.queryByTestId("champ-select-inline-error")).not.toBeInTheDocument();

    rerender(<ChampSelectTab {...baseProps} errorMsg="Falha ao atualizar filtro" />);
    const alert = screen.getByTestId("champ-select-inline-error");
    expect(alert).toHaveAttribute("role", "alert");
    expect(alert).toHaveTextContent(/Erro:.*Falha ao atualizar filtro/);
    expect(screen.getByTestId("runes-tree")).toBeInTheDocument();
    expect(screen.getByTestId("item-blocks")).toBeInTheDocument();
  });

  it("renders discrete inline alert in ProfileTab when errorMsg occurs with a profile already loaded", () => {
    const baseProps = {
      summoner: mockSummoner,
      profile: mockProfile,
      loading: false,
      onRefresh: vi.fn(),
    };

    const { rerender } = render(<ProfileTab {...baseProps} errorMsg={null} />);
    expect(screen.queryByTestId("profile-inline-error")).not.toBeInTheDocument();

    rerender(<ProfileTab {...baseProps} errorMsg="Falha ao atualizar perfil" />);
    const alert = screen.getByTestId("profile-inline-error");
    expect(alert).toHaveAttribute("role", "alert");
    expect(alert).toHaveTextContent(/Erro:.*Falha ao atualizar perfil/);
    expect(screen.getByTestId("profile-loaded")).toBeInTheDocument();
    expect(screen.getByText("Schuma")).toBeInTheDocument();
  });

  it("renders discrete inline alert with retry in RankedChampionDetail when buildError occurs with a build loaded", () => {
    const onRetryBuild = vi.fn();
    const baseProps = {
      selectedChampion: mockRankedChampions[2],
      championBuild: mockAhriBuild,
      buildLoading: false,
      detailStatusTag: "OP · #1",
      orderedSpells: mockAhriBuild.spells ?? [],
      selectedRunePageIndex: 0,
      selectedBuildIndex: 0,
      onDetailFilterChange: vi.fn(),
      onBackToTierList: vi.fn(),
      onRetryBuild,
      onSelectRunePage: vi.fn(),
      onSelectBuild: vi.fn(),
    };

    const { rerender } = render(<RankedChampionDetail {...baseProps} buildError={null} />);
    expect(screen.queryByTestId("ranked-inline-error")).not.toBeInTheDocument();

    rerender(<RankedChampionDetail {...baseProps} buildError="Falha ao buscar filtro ranqueado" />);
    const alert = screen.getByTestId("ranked-inline-error");
    expect(alert).toHaveAttribute("role", "alert");
    expect(alert).toHaveTextContent(/Erro:.*Falha ao buscar filtro ranqueado/);
    expect(screen.getByTestId("runes-tree")).toBeInTheDocument();

    const retryBtn = within(alert).getByRole("button", { name: "Tentar novamente" });
    fireEvent.click(retryBtn);
    expect(onRetryBuild).toHaveBeenCalledTimes(1);

    rerender(
      <RankedChampionDetail {...baseProps} buildLoading={true} buildError="Falha ao buscar filtro ranqueado" />
    );
    expect(within(screen.getByTestId("ranked-inline-error")).getByRole("button", { name: "Tentar novamente" })).toBeDisabled();
  });

  it("renders discrete inline alert with retry in ArenaChampionDetail when buildError occurs with a build loaded", () => {
    const onRetryBuild = vi.fn();
    const baseProps = {
      selectedChampion: mockArenaChampions[0],
      championBuild: mockArenaMasterYiBuild,
      buildLoading: false,
      detailStatusTag: "OP · #1 Arena",
      selectedBuildIndex: 0,
      onDetailFilterChange: vi.fn(),
      onBackToTierList: vi.fn(),
      onRetryBuild,
      onSelectBuild: vi.fn(),
      onSelectSynergyChampion: vi.fn(),
    };

    const { rerender } = render(<ArenaChampionDetail {...baseProps} buildError={null} />);
    expect(screen.queryByTestId("arena-inline-error")).not.toBeInTheDocument();

    rerender(<ArenaChampionDetail {...baseProps} buildError="Falha na Arena" />);
    const alert = screen.getByTestId("arena-inline-error");
    expect(alert).toHaveAttribute("role", "alert");
    expect(alert).toHaveTextContent(/Erro:.*Falha na Arena/);
    expect(screen.getByTestId("arena-augments-card")).toBeInTheDocument();

    fireEvent.click(within(alert).getByRole("button", { name: "Tentar novamente" }));
    expect(onRetryBuild).toHaveBeenCalledTimes(1);
  });

  it("renders discrete inline alert with retry in AramClassicChampionDetail when buildError occurs with a build loaded", () => {
    const onRetryBuild = vi.fn();
    const baseProps = {
      selectedChampion: mockAramChampions[0],
      championBuild: mockAhriBuild,
      buildLoading: false,
      detailStatusTag: "OP · #1 ARAM",
      orderedSpells: mockAhriBuild.spells ?? [],
      selectedRunePageIndex: 0,
      selectedBuildIndex: 0,
      onDetailFilterChange: vi.fn(),
      onBackToTierList: vi.fn(),
      onRetryBuild,
      onSelectRunePage: vi.fn(),
      onSelectBuild: vi.fn(),
    };

    const { rerender } = render(<AramClassicChampionDetail {...baseProps} buildError={null} />);
    expect(screen.queryByTestId("aram-classic-inline-error")).not.toBeInTheDocument();

    rerender(<AramClassicChampionDetail {...baseProps} buildError="Falha no ARAM" />);
    const alert = screen.getByTestId("aram-classic-inline-error");
    expect(alert).toHaveAttribute("role", "alert");
    expect(alert).toHaveTextContent(/Erro:.*Falha no ARAM/);
    expect(screen.getByTestId("runes-tree")).toBeInTheDocument();

    fireEvent.click(within(alert).getByRole("button", { name: "Tentar novamente" }));
    expect(onRetryBuild).toHaveBeenCalledTimes(1);
  });
});
