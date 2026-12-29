import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { I18nProvider } from "../../../i18n";
import type { PlayerProfile, RecentMatchInfo } from "../../../types";
import { computeMatchAverages } from "../profileHelpers";
import { ProfileTab } from "../ProfileTab";
import { mockProfile, mockSummoner } from "./profileFixtures";

function makeMatch(id: number, overrides: Partial<RecentMatchInfo>): RecentMatchInfo {
  return {
    ...mockProfile.recent_matches[0],
    game_id: id,
    ...overrides,
  };
}

describe("FEAT-02.2 — Match Averages & Clickable Streak Pills", () => {
  it("computes average KDA and CS/min excluding remakes and Arena CS, and handles Perfect KDA", () => {
    expect(computeMatchAverages([])).toBeNull();
    expect(computeMatchAverages([makeMatch(1, { remake: true })])).toBeNull();

    const mixed = [
      makeMatch(1, { kills: 10, deaths: 2, assists: 6, cs: 210, game_duration_secs: 1800, game_mode_key: "ranked_solo" }),
      makeMatch(2, { kills: 4, deaths: 4, assists: 8, cs: 120, game_duration_secs: 1200, game_mode_key: "aram" }),
      makeMatch(3, { kills: 8, deaths: 2, assists: 4, cs: 0, game_duration_secs: 900, game_mode_key: "arena" }),
      makeMatch(4, { kills: 0, deaths: 0, assists: 0, cs: 0, remake: true }),
    ];
    const avg = computeMatchAverages(mixed);
    expect(avg).not.toBeNull();
    expect(avg!.avgKills).toBeCloseTo(22 / 3, 4);
    expect(avg!.avgDeaths).toBeCloseTo(8 / 3, 4);
    expect(avg!.avgAssists).toBeCloseTo(6, 4);
    expect(avg!.kdaRatio).toBeCloseTo((22 + 18) / 8, 4);
    // CS/min ignores Arena (0 CS) and remake: (210/30 + 120/20) / 2 = (7.0 + 6.0) / 2 = 6.5
    expect(avg!.avgCsPerMin).toBeCloseTo(6.5, 4);

    // Perfect KDA + Arena-only CS/min null
    const perfectArena = [
      makeMatch(5, { kills: 6, deaths: 0, assists: 9, cs: 0, game_mode_key: "arena", game_duration_secs: 900 }),
    ];
    const perfectAvg = computeMatchAverages(perfectArena);
    expect(perfectAvg?.kdaRatio).toBeNull();
    expect(perfectAvg?.avgCsPerMin).toBeNull();
  });

  it("displays average KDA and CS/min, updates dynamically on filter, and omits CS/min in Arena-only filter", async () => {
    const profile: PlayerProfile = {
      ...mockProfile,
      recent_matches: [
        makeMatch(3001, { champion_name: "Ahri", kills: 10, deaths: 2, assists: 8, cs: 240, game_duration_secs: 1800, game_mode_key: "ranked_solo", game_mode_label: "Solo/Duo", win: true }),
        makeMatch(3002, { champion_name: "Zed", kills: 8, deaths: 0, assists: 4, cs: 0, game_duration_secs: 900, game_mode_key: "arena", game_mode_label: "Arena", win: true }),
      ],
    };

    const { rerender } = render(
      <I18nProvider locale="pt_BR">
        <ProfileTab summoner={mockSummoner} profile={profile} loading={false} errorMsg={null} onRefresh={vi.fn()} />
      </I18nProvider>
    );

    expect(screen.getByTestId("avg-kda-stat")).toHaveTextContent("KDA Médio");
    expect(screen.getByTestId("avg-kda-stat")).toHaveTextContent("15.00 KDA");
    expect(screen.getByTestId("avg-kda-stat")).toHaveTextContent("9.0/1.0/6.0");
    expect(screen.getByTestId("avg-cs-stat")).toHaveTextContent("CS/min Médio");
    expect(screen.getByTestId("avg-cs-stat")).toHaveTextContent("8.0");
    expect(screen.getByTestId("streak-pill-3001")).toHaveAttribute(
      "aria-label",
      "Ver partida de Ahri (10/2/8) — Vitória"
    );

    rerender(
      <I18nProvider locale="en_US">
        <ProfileTab summoner={mockSummoner} profile={profile} loading={false} errorMsg={null} onRefresh={vi.fn()} />
      </I18nProvider>
    );
    expect(screen.getByTestId("avg-kda-stat")).toHaveTextContent("Avg KDA");
    expect(screen.getByTestId("avg-cs-stat")).toHaveTextContent("Avg CS/min");

    rerender(
      <I18nProvider locale="pt_BR">
        <ProfileTab summoner={mockSummoner} profile={profile} loading={false} errorMsg={null} onRefresh={vi.fn()} />
      </I18nProvider>
    );

    // Filter to Arena only: Perfect KDA and CS/min hidden
    fireEvent.click(screen.getByTestId("profile-subtab-matches"));
    fireEvent.click(await screen.findByTestId("mode-filter-arena"));
    fireEvent.click(screen.getByTestId("profile-subtab-overview"));
    expect(screen.getByTestId("avg-kda-stat")).toHaveTextContent("Perfeito");
    expect(screen.queryByTestId("avg-cs-stat")).not.toBeInTheDocument();

    // Switch back to All and search Ahri
    fireEvent.click(screen.getByTestId("profile-subtab-matches"));
    fireEvent.click(screen.getByTestId("mode-filter-all"));
    fireEvent.change(screen.getByLabelText("Filtrar partidas por campeão"), { target: { value: "ahri" } });
    fireEvent.click(screen.getByTestId("profile-subtab-overview"));
    expect(screen.getByTestId("avg-kda-stat")).toHaveTextContent("9.00 KDA");
    expect(screen.getByTestId("avg-cs-stat")).toHaveTextContent("8.0");
  });

  it("turns streak pills into accessible buttons that jump to Matches sub-tab and expand the corresponding match card, including repeated clicks", async () => {
    const scrollSpy = vi.fn();
    HTMLElement.prototype.scrollIntoView = scrollSpy;

    render(
      <I18nProvider locale="en_US">
        <ProfileTab summoner={null} profile={mockProfile} loading={false} errorMsg={null} onRefresh={vi.fn()} />
      </I18nProvider>
    );

    const pillBtn = screen.getByTestId("streak-pill-1005");
    expect(pillBtn.tagName).toBe("BUTTON");
    expect(pillBtn).toHaveAttribute("aria-label", "View Zed match (9/3/7) — Victory");

    fireEvent.click(pillBtn);
    expect(screen.getByTestId("profile-subpanel-matches")).toBeInTheDocument();
    expect(await screen.findByTestId("match-details-1005")).toBeInTheDocument();
    expect(scrollSpy).toHaveBeenCalledTimes(1);
    expect(scrollSpy).toHaveBeenCalledWith({ behavior: "smooth", block: "start" });

    // Return to Overview and click the exact same streak pill again to verify re-expand & re-scroll
    fireEvent.click(screen.getByTestId("profile-subtab-overview"));
    fireEvent.click(screen.getByTestId("streak-pill-1005"));
    expect(screen.getByTestId("match-details-1005")).toBeInTheDocument();
    expect(scrollSpy).toHaveBeenCalledTimes(2);
  });
});
