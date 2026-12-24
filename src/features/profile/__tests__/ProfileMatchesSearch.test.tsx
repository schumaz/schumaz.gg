import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { I18nProvider } from "../../../i18n";
import type { PlayerProfile, RecentMatchInfo } from "../../../types";
import { ProfileTab } from "../ProfileTab";
import { mockProfile, mockSummoner } from "./profileFixtures";

function makeMatch(id: number, overrides: Partial<RecentMatchInfo>): RecentMatchInfo {
  return {
    ...mockProfile.recent_matches[0],
    game_id: id,
    ...overrides,
  };
}

describe("FEAT-02.1 — Profile Match History Champion Search", () => {
  it("filters matches by champion with normalizeChampionSearch and dynamically recalculates Win/Loss, Highlight, and Streak", () => {
    const profile: PlayerProfile = {
      ...mockProfile,
      recent_matches: [
        makeMatch(2001, { champion_id: 145, champion_name: "Kai'Sa", game_mode_key: "ranked_solo", game_mode_label: "Solo/Duo", win: true }),
        makeMatch(2002, { champion_id: 145, champion_name: "Kai'Sa", game_mode_key: "aram", game_mode_label: "ARAM", win: false }),
        makeMatch(2003, { champion_id: 36, champion_name: "Dr. Mundo", game_mode_key: "ranked_solo", game_mode_label: "Solo/Duo", win: true }),
        makeMatch(2004, { champion_id: 103, champion_name: "Ahri", game_mode_key: "ranked_solo", game_mode_label: "Solo/Duo", win: false }),
        makeMatch(2005, { champion_id: 103, champion_name: "Ahri", game_mode_key: "ranked_solo", game_mode_label: "Solo/Duo", win: false }),
        makeMatch(2006, { champion_id: 103, champion_name: "Ahri", game_mode_key: "ranked_solo", game_mode_label: "Solo/Duo", win: true }),
      ],
    };

    render(
      <I18nProvider locale="pt_BR">
        <ProfileTab
          summoner={mockSummoner}
          profile={profile}
          loading={false}
          errorMsg={null}
          onRefresh={vi.fn()}
        />
      </I18nProvider>
    );

    // Baseline: Ahri is highlighted (3 games, 1W 2L)
    expect(screen.getAllByTestId(/^match-item-/)).toHaveLength(6);
    expect(screen.getByTestId("highlighted-champion")).toHaveTextContent("Ahri");
    expect(screen.getByTestId("win-count")).toHaveTextContent("3");
    expect(screen.getByTestId("loss-count")).toHaveTextContent("3");
    expect(screen.getByTestId("recent-streak").querySelectorAll(".streak-pill")).toHaveLength(6);

    const searchInput = screen.getByLabelText("Filtrar partidas por campeão");

    // Punctuation-insensitive search: "kaisa" matches "Kai'Sa"
    fireEvent.change(searchInput, { target: { value: "kaisa" } });
    expect(screen.getAllByTestId(/^match-item-/)).toHaveLength(2);
    expect(screen.getByTestId("match-item-2001")).toBeInTheDocument();
    expect(screen.getByTestId("match-item-2002")).toBeInTheDocument();
    expect(screen.getByTestId("win-count")).toHaveTextContent("1");
    expect(screen.getByTestId("loss-count")).toHaveTextContent("1");
    expect(screen.getByTestId("winloss-donut-svg")).toHaveTextContent("50%");
    expect(screen.getByTestId("highlighted-champion")).toHaveTextContent("Kai'Sa");
    const kaisaPills = Array.from(
      screen.getByTestId("recent-streak").querySelectorAll(".streak-pill")
    ).map((el) => el.textContent);
    expect(kaisaPills).toEqual(["V", "D"]);

    // Combine mode filter + champion search
    fireEvent.click(screen.getByTestId("mode-filter-ranked_solo"));
    expect(screen.getAllByTestId(/^match-item-/)).toHaveLength(1);
    expect(screen.getByTestId("match-item-2001")).toBeInTheDocument();
    expect(screen.getByTestId("win-count")).toHaveTextContent("1");
    expect(screen.getByTestId("loss-count")).toHaveTextContent("0");
    expect(screen.getByTestId("winloss-donut-svg")).toHaveTextContent("100%");

    // Search "drmundo" matches "Dr. Mundo"
    fireEvent.change(searchInput, { target: { value: "drmundo" } });
    expect(screen.getAllByTestId(/^match-item-/)).toHaveLength(1);
    expect(screen.getByTestId("match-item-2003")).toBeInTheDocument();
    expect(screen.getByTestId("highlighted-champion")).toHaveTextContent("Dr. Mundo");

    // Clearing via Escape restores all Solo/Duo matches
    fireEvent.keyDown(searchInput, { key: "Escape" });
    expect(searchInput).toHaveValue("");
    expect(screen.getAllByTestId(/^match-item-/)).toHaveLength(5);
  });

  it("shows localized empty states when no matches match the query and resets search on summoner switch", () => {
    const { rerender } = render(
      <I18nProvider locale="pt_BR">
        <ProfileTab
          summoner={mockSummoner}
          profile={mockProfile}
          loading={false}
          errorMsg={null}
          onRefresh={vi.fn()}
        />
      </I18nProvider>
    );

    const searchInput = screen.getByLabelText("Filtrar partidas por campeão");
    fireEvent.change(searchInput, { target: { value: "Teemo" } });

    expect(screen.queryAllByTestId(/^match-item-/)).toHaveLength(0);
    expect(screen.getByTestId("matches-empty-state")).toHaveTextContent(
      'Nenhuma partida encontrada para "Teemo".'
    );
    expect(screen.getByTestId("winloss-chart-card")).toHaveTextContent(
      "Sem partidas para o filtro selecionado."
    );

    // Verify EN-US localization
    rerender(
      <I18nProvider locale="en_US">
        <ProfileTab
          summoner={mockSummoner}
          profile={mockProfile}
          loading={false}
          errorMsg={null}
          onRefresh={vi.fn()}
        />
      </I18nProvider>
    );

    expect(screen.getByLabelText("Filter matches by champion")).toHaveValue("Teemo");
    expect(screen.getByTestId("matches-empty-state")).toHaveTextContent(
      'No matches found for "Teemo".'
    );

    // Switching summoner clears the search query automatically
    const otherSummoner = { ...mockSummoner, summonerId: 777000, gameName: "Other" };
    rerender(
      <I18nProvider locale="en_US">
        <ProfileTab
          summoner={otherSummoner}
          profile={{ ...mockProfile, summoner: otherSummoner }}
          loading={false}
          errorMsg={null}
          onRefresh={vi.fn()}
        />
      </I18nProvider>
    );

    expect(screen.getByLabelText("Filter matches by champion")).toHaveValue("");
    expect(screen.getAllByTestId(/^match-item-/)).toHaveLength(10);
  });
});
