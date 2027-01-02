import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { I18nProvider } from "../../../i18n";
import { profileIpc } from "../../../services/ipc";
import type { PlayerProfile, RecentMatchInfo } from "../../../types";
import { ProfileTab } from "../ProfileTab";
import { mockProfile, mockSummoner } from "./profileFixtures";
import { make5v5ScoreboardDetail } from "./scoreboardFixtures";

function makeMatch(id: number, overrides: Partial<RecentMatchInfo>): RecentMatchInfo {
  return {
    ...mockProfile.recent_matches[0],
    game_id: id,
    ...overrides,
  };
}

describe("FEAT-02.1 — Profile Match History Champion Search", () => {
  it("filters matches by champion with normalizeChampionSearch and dynamically recalculates Win/Loss, Highlight, and Streak", async () => {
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

    // Baseline: Ahri is highlighted (3 games, 1W 2L) in Overview
    expect(screen.getByTestId("highlighted-champion")).toHaveTextContent("Ahri");
    expect(screen.getByTestId("win-count")).toHaveTextContent("3");
    expect(screen.getByTestId("loss-count")).toHaveTextContent("3");
    expect(screen.getByTestId("recent-streak").querySelectorAll(".streak-pill")).toHaveLength(6);

    fireEvent.click(screen.getByTestId("profile-subtab-matches"));
    expect(await screen.findAllByTestId(/^match-item-/)).toHaveLength(6);
    const searchInput = screen.getByLabelText("Filtrar partidas por campeão");

    // Punctuation-insensitive search: "kaisa" matches "Kai'Sa" and displays clearable active champion badge + filter summary
    fireEvent.change(searchInput, { target: { value: "kaisa" } });
    expect(screen.getAllByTestId(/^match-item-/)).toHaveLength(2);
    expect(screen.getByTestId("matches-filter-summary")).toHaveTextContent("50% WR");
    expect(screen.getByTestId("matches-active-champion-badge")).toHaveTextContent("Kai'Sa");
    expect(screen.getByTestId("match-item-2001")).toBeInTheDocument();
    expect(screen.getByTestId("match-item-2002")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("profile-subtab-overview"));
    expect(screen.getByTestId("win-count")).toHaveTextContent("1");
    expect(screen.getByTestId("loss-count")).toHaveTextContent("1");
    expect(screen.getByTestId("winloss-donut-svg")).toHaveTextContent("50%");
    expect(screen.getByTestId("highlighted-champion")).toHaveTextContent("Kai'Sa");
    const kaisaPills = Array.from(
      screen.getByTestId("recent-streak").querySelectorAll(".streak-pill")
    ).map((el) => el.textContent);
    expect(kaisaPills).toEqual(["V", "D"]);

    // Combine mode filter + champion search
    fireEvent.click(screen.getByTestId("profile-subtab-matches"));
    fireEvent.click(screen.getByTestId("mode-filter-ranked_solo"));
    expect(screen.getAllByTestId(/^match-item-/)).toHaveLength(1);
    expect(screen.getByTestId("match-item-2001")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("profile-subtab-overview"));
    expect(screen.getByTestId("win-count")).toHaveTextContent("1");
    expect(screen.getByTestId("loss-count")).toHaveTextContent("0");
    expect(screen.getByTestId("winloss-donut-svg")).toHaveTextContent("100%");

    // Search "drmundo" matches "Dr. Mundo"
    fireEvent.click(screen.getByTestId("profile-subtab-matches"));
    const searchInput2 = screen.getByLabelText("Filtrar partidas por campeão");
    fireEvent.change(searchInput2, { target: { value: "drmundo" } });
    expect(screen.getAllByTestId(/^match-item-/)).toHaveLength(1);
    expect(screen.getByTestId("match-item-2003")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("profile-subtab-overview"));
    expect(screen.getByTestId("highlighted-champion")).toHaveTextContent("Dr. Mundo");

    // Clearing via active champion badge restores all Solo/Duo matches
    fireEvent.click(screen.getByTestId("profile-subtab-matches"));
    expect(screen.getByTestId("matches-active-champion-badge")).toHaveTextContent("Dr. Mundo");
    fireEvent.click(screen.getByTestId("matches-clear-champion-badge"));
    expect(screen.getByLabelText("Filtrar partidas por campeão")).toHaveValue("");
    expect(screen.queryByTestId("matches-active-champion-badge")).not.toBeInTheDocument();
    expect(screen.getAllByTestId(/^match-item-/)).toHaveLength(5);

    // Clearing via Escape also restores all Solo/Duo matches
    fireEvent.change(screen.getByLabelText("Filtrar partidas por campeão"), { target: { value: "drmundo" } });
    expect(screen.getAllByTestId(/^match-item-/)).toHaveLength(1);
    fireEvent.keyDown(screen.getByLabelText("Filtrar partidas por campeão"), { key: "Escape" });
    expect(screen.getByLabelText("Filtrar partidas por campeão")).toHaveValue("");
    expect(screen.getAllByTestId(/^match-item-/)).toHaveLength(5);
  });

  it("shows localized empty states when no matches match the query and resets search on summoner switch", async () => {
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

    fireEvent.click(screen.getByTestId("profile-subtab-matches"));
    const searchInput = await screen.findByLabelText("Filtrar partidas por campeão");
    fireEvent.change(searchInput, { target: { value: "Teemo" } });

    expect(screen.queryAllByTestId(/^match-item-/)).toHaveLength(0);
    expect(screen.getByTestId("matches-empty-state")).toHaveTextContent(
      'Nenhuma partida encontrada para "Teemo".'
    );
    fireEvent.click(screen.getByTestId("profile-subtab-overview"));
    expect(screen.getByTestId("winloss-chart-card")).toHaveTextContent(
      "Sem partidas para o filtro selecionado."
    );

    // Verify EN-US localization
    fireEvent.click(screen.getByTestId("profile-subtab-matches"));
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

  it("expands the first filtered match on Enter while ignoring IME composition and empty results", async () => {
    const scoreboardSpy = vi
      .spyOn(profileIpc, "getMatchScoreboardDetail")
      .mockImplementation((gameId) => Promise.resolve(make5v5ScoreboardDetail(gameId)));
    const profile: PlayerProfile = {
      ...mockProfile,
      recent_matches: [
        makeMatch(3001, { champion_id: 103, champion_name: "Ahri", win: true }),
        makeMatch(3002, { champion_id: 145, champion_name: "Kai'Sa", win: false }),
      ],
    };

    try {
      render(
        <I18nProvider locale="pt_BR">
          <ProfileTab
            summoner={mockSummoner}
            profile={profile}
            loading={false}
            errorMsg={null}
            onRefresh={vi.fn()}
            activeSubTab="matches"
          />
        </I18nProvider>
      );

      const searchInput = await screen.findByLabelText("Filtrar partidas por campeão");
      const firstBtn = () => screen.getByTestId("match-item-3001").querySelector("button.match-row-btn")!;
      const secondBtn = () => screen.getByTestId("match-item-3002").querySelector("button.match-row-btn")!;

      fireEvent.change(searchInput, { target: { value: "kaisa" } });
      fireEvent.keyDown(searchInput, { key: "Enter", isComposing: true });
      expect(secondBtn()).toHaveAttribute("aria-expanded", "false");

      fireEvent.keyDown(searchInput, { key: "Enter" });
      expect(secondBtn()).toHaveAttribute("aria-expanded", "true");
      const details3002 = await screen.findByTestId("match-details-3002");
      await within(details3002).findByTestId("scoreboard-player-1");

      // Pressing Enter again keeps it expanded (does not toggle closed)
      fireEvent.keyDown(searchInput, { key: "Enter" });
      expect(secondBtn()).toHaveAttribute("aria-expanded", "true");

      // No-match Enter is a no-op
      fireEvent.change(searchInput, { target: { value: "zzzzz" } });
      fireEvent.keyDown(searchInput, { key: "Enter" });

      // Clearing restores list and Enter expands the first match
      fireEvent.change(searchInput, { target: { value: "" } });
      fireEvent.keyDown(searchInput, { key: "Enter" });
      expect(firstBtn()).toHaveAttribute("aria-expanded", "true");
      const details3001 = await screen.findByTestId("match-details-3001");
      await within(details3001).findByTestId("scoreboard-player-1");
    } finally {
      scoreboardSpy.mockRestore();
    }
  });
});
