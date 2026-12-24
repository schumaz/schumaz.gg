import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { I18nProvider } from "../../../i18n";
import { ProfileHeroCard } from "../ProfileHeroCard";
import profileHeroCss from "../ProfileHeroCard.css?raw";
import { mockProfile, mockSummoner } from "./profileFixtures";

describe("MIN-03 — ProfileHeroCard Riot ID copy", () => {
  const originalClipboard = navigator.clipboard;

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    Object.defineProperty(navigator, "clipboard", {
      value: originalClipboard,
      configurable: true,
    });
  });

  it("copies gameName#tagLine on click, shows localized Copiado!/Copied! feedback briefly, and resets", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    const { rerender } = render(
      <I18nProvider locale="pt_BR">
        <ProfileHeroCard
          summoner={mockSummoner}
          displaySummoner={mockSummoner}
          profile={mockProfile}
          loading={false}
          onRefresh={vi.fn()}
        />
      </I18nProvider>
    );

    const copyBtn = screen.getByTestId("copy-riot-id-btn");
    expect(screen.queryByTestId("profile-riot-id-copied")).not.toBeInTheDocument();

    await act(async () => {
      fireEvent.click(copyBtn);
      await Promise.resolve();
    });

    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText).toHaveBeenCalledWith("Schuma#BR1");
    expect(screen.getByTestId("profile-riot-id-copied")).toHaveTextContent("Copiado!");

    await act(async () => {
      vi.advanceTimersByTime(1800);
    });
    expect(screen.queryByTestId("profile-riot-id-copied")).not.toBeInTheDocument();

    rerender(
      <I18nProvider locale="en_US">
        <ProfileHeroCard
          summoner={{ ...mockSummoner, tagLine: "" }}
          displaySummoner={{ ...mockSummoner, tagLine: "" }}
          profile={mockProfile}
          loading={false}
          onRefresh={vi.fn()}
        />
      </I18nProvider>
    );

    await act(async () => {
      fireEvent.click(screen.getByTestId("copy-riot-id-btn"));
      await Promise.resolve();
    });

    expect(writeText).toHaveBeenLastCalledWith("Schuma");
    expect(screen.getByTestId("profile-riot-id-copied")).toHaveTextContent("Copied!");
  });

  it("fails silently when clipboard API is unavailable or rejects", async () => {
    const writeText = vi.fn().mockRejectedValue(new Error("Clipboard blocked"));
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    render(
      <I18nProvider locale="pt_BR">
        <ProfileHeroCard
          summoner={mockSummoner}
          displaySummoner={mockSummoner}
          profile={mockProfile}
          loading={false}
          onRefresh={vi.fn()}
        />
      </I18nProvider>
    );

    await act(async () => {
      fireEvent.click(screen.getByTestId("copy-riot-id-btn"));
      await Promise.resolve();
    });

    expect(screen.queryByTestId("profile-riot-id-copied")).not.toBeInTheDocument();
  });

  it("enforces locked large summoner name (no challenge badges), XP ring, LP bar, skin credit, and dock sub-tabs", () => {
    const onSelectSubTab = vi.fn();
    const enrichedProfile = {
      ...mockProfile,
      ranked_stats: [
        {
          ...mockProfile.ranked_stats[0],
          highest_tier: "MASTER",
          highest_tier_label: "Mestre",
          highest_division: "",
          previous_season_tier: "DIAMOND",
          previous_season_tier_label: "Diamante",
          previous_season_division: "IV",
        },
        {
          ...mockProfile.ranked_stats[1],
          is_provisional: true,
          provisional_games_remaining: 3,
        },
      ],
      challenges: {
        overall_level: "DIAMOND",
        overall_level_label: "Diamante",
        total_points: 14250,
        title: "Campeão Poro",
        title_level: "MASTER",
      },
    };

    const { rerender } = render(
      <I18nProvider locale="pt_BR">
        <ProfileHeroCard
          summoner={{ ...mockSummoner, percentCompleteForNextLevel: 64 }}
          displaySummoner={{ ...mockSummoner, percentCompleteForNextLevel: 64 }}
          profile={enrichedProfile}
          loading={false}
          onRefresh={vi.fn()}
          activeSubTab="overview"
          onSelectSubTab={onSelectSubTab}
          matchesCount={10}
          masteriesCount={4}
        />
      </I18nProvider>
    );

    // LOCKED INVARIANT: Summoner name must remain large and centered, with zero challenge/title badges below it
    expect(profileHeroCss).toContain(
      "font-size: clamp(32.2px, min(4.6vw, calc(61.6px + var(--ui-grow) * 0.9)), 72px);"
    );
    expect(profileHeroCss).not.toContain(".profile-challenges-row");
    expect(screen.queryByTestId("profile-challenges-row")).not.toBeInTheDocument();
    expect(screen.queryByTestId("profile-challenge-title")).not.toBeInTheDocument();
    expect(screen.queryByTestId("profile-challenge-crystal")).not.toBeInTheDocument();

    expect(screen.getByTestId("profile-xp-ring")).toBeInTheDocument();
    expect(screen.getByTestId("ranked-lp-bar-RANKED_SOLO_5x5").firstElementChild).toHaveStyle({ width: "67%" });
    expect(screen.getByTestId("ranked-history-RANKED_SOLO_5x5")).toHaveTextContent("Pico: Mestre · Ant.: Diamante IV");
    expect(screen.getByTestId("ranked-provisional-RANKED_FLEX_SR")).toHaveTextContent("Prov. · 3");
    expect(screen.getByTestId("profile-skin-credit")).toHaveTextContent("Ahri Florescer Espiritual");

    const tablist = screen.getByRole("tablist", { name: "Seções do perfil" });
    expect(tablist).toHaveClass("profile-subtab-dock");
    expect(screen.getByTestId("profile-subtab-masteries")).toHaveTextContent("Maestrias");
    fireEvent.keyDown(tablist, { key: "ArrowRight" });
    expect(onSelectSubTab).toHaveBeenLastCalledWith("matches");
    fireEvent.keyDown(tablist, { key: "End" });
    expect(onSelectSubTab).toHaveBeenLastCalledWith("masteries");
    fireEvent.keyDown(tablist, { key: "Home" });
    expect(onSelectSubTab).toHaveBeenLastCalledWith("overview");

    rerender(
      <I18nProvider locale="pt_BR">
        <ProfileHeroCard
          summoner={mockSummoner}
          displaySummoner={mockSummoner}
          profile={{ ...mockProfile, background_skin_name: "", challenges: null }}
          loading={false}
          onRefresh={vi.fn()}
        />
      </I18nProvider>
    );
    expect(screen.queryByTestId("profile-xp-ring")).not.toBeInTheDocument();
    expect(screen.queryByTestId("profile-skin-credit")).not.toBeInTheDocument();
  });
});
