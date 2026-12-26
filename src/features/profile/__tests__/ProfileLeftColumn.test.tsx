import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { I18nProvider } from "../../../i18n";
import type { PlayerProfile } from "../../../types";
import { ProfileTab } from "../ProfileTab";
import { computeHighlightedChampion } from "../profileHelpers";
import profileTabCss from "../ProfileTab.css?raw";
import profileOverviewCss from "../ProfileOverview.css?raw";
import { mockProfile, mockSummoner } from "./profileFixtures";

let injectedStyleEl: HTMLStyleElement | null = null;

afterEach(() => {
  injectedStyleEl?.remove();
  injectedStyleEl = null;
});

function buildStreakProfile(): PlayerProfile {
  return {
    ...mockProfile,
    recent_matches: [
      {
        ...mockProfile.recent_matches[0],
        game_id: 999,
        win: false,
        remake: true,
        kills: 0,
        deaths: 0,
        assists: 0,
      },
      ...mockProfile.recent_matches,
      {
        ...mockProfile.recent_matches[0],
        game_id: 1010,
        win: true,
        remake: false,
      },
    ],
  };
}

describe("P15.0 — ProfileLeftColumn Win/Loss & Recent Form Layout Regression", () => {
  it("renders all 10 non-remake W/L (V/D) streak pills inside [data-testid='recent-streak']", () => {
    const profile = buildStreakProfile();

    const { rerender } = render(
      <I18nProvider locale="en_US">
        <ProfileTab
          summoner={mockSummoner}
          profile={profile}
          loading={false}
          errorMsg={null}
          onRefresh={vi.fn()}
        />
      </I18nProvider>
    );

    const bentoEl = screen.getByTestId("profile-overview-bento");
    const winLossCard = screen.getByTestId("winloss-chart-card");
    const latestMatchesCard = screen.getByTestId("overview-latest-matches");
    expect(bentoEl).toContainElement(winLossCard);
    expect(bentoEl).toContainElement(latestMatchesCard);
    expect(screen.queryByTestId("top-masteries-card")).not.toBeInTheDocument();

    const streakBlock = screen.getByTestId("recent-streak");
    expect(winLossCard).toContainElement(streakBlock);
    expect(streakBlock.querySelector(".recent-streak-label")).toHaveTextContent("Recent form");

    const enPills = Array.from(streakBlock.querySelectorAll(".recent-streak-pills .streak-pill"));
    expect(enPills).toHaveLength(10);
    expect(enPills.map((pill) => pill.textContent)).toEqual([
      "W",
      "W",
      "L",
      "W",
      "W",
      "W",
      "L",
      "L",
      "W",
      "L",
    ]);
    for (const pill of enPills) {
      expect(pill.classList.contains("win") || pill.classList.contains("loss")).toBe(true);
      expect(pill.getAttribute("title")?.trim().length).toBeGreaterThan(0);
    }

    rerender(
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

    expect(screen.getByTestId("recent-streak").querySelector(".recent-streak-label")).toHaveTextContent(
      "Sequência recente"
    );
    const ptPills = Array.from(
      screen.getByTestId("recent-streak").querySelectorAll(".recent-streak-pills .streak-pill")
    );
    expect(ptPills).toHaveLength(10);
    expect(ptPills.map((pill) => pill.textContent)).toEqual([
      "V",
      "V",
      "D",
      "V",
      "V",
      "V",
      "D",
      "D",
      "V",
      "D",
    ]);
  });

  it("locks desktop Bento overview to zero scroll with minmax(0, >=1fr) tracks and uniform streak pills", () => {
    injectedStyleEl = document.createElement("style");
    injectedStyleEl.textContent = [profileTabCss, profileOverviewCss].join("\n");
    document.head.appendChild(injectedStyleEl);

    render(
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

    const bentoStyle = window.getComputedStyle(screen.getByTestId("profile-overview-bento"));
    expect(bentoStyle.overflow).toBe("hidden");

    const winLossStyle = window.getComputedStyle(screen.getByTestId("winloss-chart-card"));
    expect(winLossStyle.display).toBe("flex");
    expect(winLossStyle.flexDirection).toBe("column");

    const streakBlock = screen.getByTestId("recent-streak");
    expect(window.getComputedStyle(streakBlock).flexShrink).toBe("0");

    const firstPill = streakBlock.querySelector(".streak-pill")!;
    const firstPillStyle = window.getComputedStyle(firstPill);
    expect(firstPillStyle.flexShrink).toBe("0");
    expect(firstPillStyle.width).toBe(firstPillStyle.height);
    expect(profileOverviewCss).toMatch(/\.streak-pill\s*\{[^}]*width:\s*clamp\(22px,/);
    expect(profileOverviewCss).toMatch(
      /\.profile-overview-bento\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\);[^}]*grid-template-rows:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\);/
    );
    expect(profileOverviewCss).toMatch(
      /\.profile-latest-matches-card\s*\{[^}]*grid-column:\s*2;[^}]*grid-row:\s*1\s*\/\s*-1;/
    );
    expect(profileOverviewCss).toMatch(
      /\.overview-latest-list\s*\{[^}]*justify-content:\s*flex-start;[^}]*overflow:\s*hidden;/
    );
  });
});

describe("FEAT-02.2 — HighlightedChampion click shortcut", () => {
  it("includes championId in computeHighlightedChampion and opens build when clicked", () => {
    const highlighted = computeHighlightedChampion(mockProfile.recent_matches);
    expect(highlighted).not.toBeNull();
    expect(highlighted?.championId).toBe(103);
    expect(highlighted?.name).toBe("Ahri");

    const onOpenChampionBuild = vi.fn();
    const { rerender } = render(
      <I18nProvider locale="pt_BR">
        <ProfileTab
          summoner={mockSummoner}
          profile={mockProfile}
          loading={false}
          errorMsg={null}
          onRefresh={vi.fn()}
          onOpenChampionBuild={onOpenChampionBuild}
        />
      </I18nProvider>
    );

    const highlightedBtn = screen.getByTestId("highlighted-champion");
    expect(highlightedBtn.tagName).toBe("BUTTON");
    expect(highlightedBtn).toBeEnabled();
    expect(highlightedBtn).toHaveClass("is-clickable");
    expect(highlightedBtn).toHaveAttribute("aria-label", "Abrir build de Ahri na Ranqueada");
    expect(highlightedBtn).toHaveAttribute("title", "Abrir build de Ahri na Ranqueada");

    fireEvent.click(highlightedBtn);
    expect(onOpenChampionBuild).toHaveBeenCalledTimes(1);
    expect(onOpenChampionBuild).toHaveBeenCalledWith({
      championId: 103,
      championName: "Ahri",
      championIconUrl: "https://ddragon.leagueoflegends.com/cdn/16.22.1/img/champion/Ahri.png",
    });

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

    const disabledBtn = screen.getByTestId("highlighted-champion");
    expect(disabledBtn).toBeDisabled();
    expect(disabledBtn).not.toHaveClass("is-clickable");
    expect(disabledBtn).not.toHaveAttribute("aria-label");
  });

  it("forwards activeMode as gameModeKey on the highlighted champion shortcut", () => {
    const onOpenChampionBuild = vi.fn();
    const arenaProfile: PlayerProfile = {
      ...mockProfile,
      recent_matches: mockProfile.recent_matches.map((m) => ({ ...m, game_mode_key: "arena" })),
    };
    render(
      <I18nProvider locale="pt_BR">
        <ProfileTab
          summoner={mockSummoner}
          profile={arenaProfile}
          loading={false}
          errorMsg={null}
          savedModeFilter="arena"
          onRefresh={vi.fn()}
          onOpenChampionBuild={onOpenChampionBuild}
        />
      </I18nProvider>
    );
    const btn = screen.getByTestId("highlighted-champion");
    expect(btn).toHaveAttribute("aria-label", "Abrir build de Ahri na Arena");
    fireEvent.click(btn);
    expect(onOpenChampionBuild).toHaveBeenCalledWith(expect.objectContaining({ gameModeKey: "arena" }));
  });
});
