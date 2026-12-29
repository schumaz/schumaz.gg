import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { I18nProvider } from "../../../i18n";
import type { PlayerProfile, RecentMatchInfo } from "../../../types";
import { mergeProfileChampionMeta } from "../profileHelpers";
import { ProfileTab } from "../ProfileTab";
import { mockProfile, mockSummoner } from "./profileFixtures";

function makeMatch(id: number, overrides: Partial<RecentMatchInfo>): RecentMatchInfo {
  return {
    ...mockProfile.recent_matches[0],
    game_id: id,
    double_kills: 0,
    triple_kills: 0,
    quadra_kills: 0,
    penta_kills: 0,
    ...overrides,
  };
}

describe("FEAT-05.6 — ProfileOverviewView Executive Bento Dashboard", () => {
  it("renders combat KPIs, multikills, active streak, Recent Pool with Meta/Favorites, full-height Latest Matches, and sub-tab shortcuts without Top 3 Masteries", () => {
    const onToggleFavorite = vi.fn();
    const onOpenBuild = vi.fn();

    const profile: PlayerProfile = {
      ...mockProfile,
      top_masteries: [
        { ...mockProfile.top_masteries[0], champion_points_since_last_level: 15000, champion_points_until_next_level: 5000 },
        ...mockProfile.top_masteries.slice(1),
      ],
      all_masteries: [
        { ...mockProfile.top_masteries[0], champion_points_since_last_level: 15000, champion_points_until_next_level: 5000 },
        ...mockProfile.top_masteries.slice(1),
      ],
      recent_matches: [
        makeMatch(5001, { champion_id: 103, champion_name: "Ahri", lane: "mid", win: true, total_damage_dealt_to_champions: 27000, vision_score: 30, game_duration_secs: 1800, double_kills: 2, triple_kills: 1 }),
        makeMatch(5002, { champion_id: 103, champion_name: "Ahri", lane: "mid", win: true, total_damage_dealt_to_champions: 21000, vision_score: 24, game_duration_secs: 1800 }),
        makeMatch(5003, { champion_id: 238, champion_name: "Zed", lane: "top", win: false, total_damage_dealt_to_champions: 18000, vision_score: 18, game_duration_secs: 1800 }),
      ],
    };

    const metaMap = mergeProfileChampionMeta({
      ramMetaSummary: [
        { champion_id: 103, ranked_tier: 0, ranked_rank: 1, ranked_lane: "mid", arena_tier: 1, arena_rank: 5, aram_tier: 1, aram_mayhem_tier: 1 },
        { champion_id: 238, ranked_tier: 1, ranked_rank: 4, ranked_lane: "mid", arena_tier: 2, arena_rank: 20, aram_tier: 2, aram_mayhem_tier: 2 },
      ],
      favoriteChampionIds: new Set([103]),
    });

    render(
      <I18nProvider locale="pt_BR">
        <ProfileTab
          summoner={mockSummoner}
          profile={profile}
          loading={false}
          errorMsg={null}
          onRefresh={vi.fn()}
          onOpenChampionBuild={onOpenBuild}
          favoriteChampionIds={new Set([103])}
          onToggleFavoriteChampion={onToggleFavorite}
          championMetaMap={metaMap}
        />
      </I18nProvider>
    );

    // Card (a): Combat KPIs, active win streak, multikills
    expect(screen.getByTestId("active-streak-badge")).toHaveTextContent("2V seguidas");
    expect(screen.getByTestId("avg-dmg-stat")).toBeInTheDocument();
    expect(screen.getByTestId("avg-vision-stat")).toBeInTheDocument();
    expect(screen.getByTestId("multikills-badge")).toHaveTextContent("1T · 2D");

    // Card (2): Recent Pool with OP/T1 badges, favorite star toggle, and clickable Roles (SR) popover
    expect(screen.getByTestId("pool-meta-badge-103")).toHaveTextContent("OP");
    expect(screen.getByTestId("pool-meta-badge-238")).toHaveTextContent("T1");
    expect(screen.getByTestId("pool-fav-btn-103")).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByTestId("pool-fav-btn-238"));
    expect(onToggleFavorite).toHaveBeenCalledWith(238);

    expect(screen.queryByTestId("lane-distribution-bar")).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId("roles-popover-trigger"));
    expect(screen.getByTestId("lane-distribution-bar")).toBeInTheDocument();
    expect(screen.getByTestId("lane-chip-mid")).toHaveTextContent("67%");
    expect(screen.getByTestId("lane-chip-top")).toHaveTextContent("33%");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByTestId("lane-distribution-bar")).not.toBeInTheDocument();

    // Top 3 Masteries card is removed from Overview
    expect(screen.queryByTestId("top-masteries-card")).not.toBeInTheDocument();
    expect(screen.queryByTestId("view-all-masteries-btn")).not.toBeInTheDocument();

    // Right column: Full-height Latest Matches card with enriched rows (items, KDA ratio/CS)
    expect(screen.getByTestId("overview-latest-match-5001")).toBeInTheDocument();
    const firstLatestRow = screen.getByTestId("overview-latest-match-5001").parentElement!;
    expect(firstLatestRow.querySelector(".match-items-grid")).toBeInTheDocument();
    expect(firstLatestRow.querySelector(".overview-latest-kda-sub")).toBeInTheDocument();

    // Click "Ver todas" in Latest Matches to navigate to Matches sub-tab
    fireEvent.click(screen.getByTestId("overview-go-matches-btn"));
    expect(screen.getByTestId("profile-subpanel-matches")).toBeInTheDocument();
  });

  it("shows more than 3 recent matches in Overview Latest Matches while capping at 5", () => {
    const manyMatchesProfile: PlayerProfile = {
      ...mockProfile,
      recent_matches: Array.from({ length: 12 }, (_, idx) =>
        makeMatch(7000 + idx, { champion_id: 103, champion_name: "Ahri", win: idx % 2 === 0 })
      ),
    };

    render(
      <I18nProvider locale="pt_BR">
        <ProfileTab
          summoner={mockSummoner}
          profile={manyMatchesProfile}
          loading={false}
          errorMsg={null}
          onRefresh={vi.fn()}
        />
      </I18nProvider>
    );

    const renderedRows = screen
      .getByTestId("overview-latest-list")
      .querySelectorAll("[data-testid^='overview-latest-match-']");
    expect(renderedRows.length).toBe(5);
    expect(renderedRows.length).toBeLessThanOrEqual(5);
  });

  it("adapts Recent Form card to dedicated Arena metrics (Avg Placement, Top 4%, 1st Place) and omits Vision/CS", () => {
    const arenaProfile: PlayerProfile = {
      ...mockProfile,
      recent_matches: [
        makeMatch(6001, { game_mode_key: "arena", game_mode_label: "Arena", queue_id: 1700, arena_placement: 1, win: true, cs: 0 }),
        makeMatch(6002, { game_mode_key: "arena", game_mode_label: "Arena", queue_id: 1700, arena_placement: 2, win: true, cs: 0 }),
        makeMatch(6003, { game_mode_key: "arena", game_mode_label: "Arena", queue_id: 1700, arena_placement: 6, win: false, cs: 0 }),
      ],
    };

    render(
      <I18nProvider locale="pt_BR">
        <ProfileTab
          summoner={mockSummoner}
          profile={arenaProfile}
          loading={false}
          errorMsg={null}
          onRefresh={vi.fn()}
        />
      </I18nProvider>
    );

    expect(screen.getByTestId("arena-metrics-strip")).toBeInTheDocument();
    expect(screen.getByTestId("arena-avg-place-stat")).toHaveTextContent("#3.0");
    expect(screen.getByTestId("arena-top4-stat")).toHaveTextContent("67%");
    expect(screen.getByTestId("arena-first-stat")).toHaveTextContent("1");
    expect(screen.queryByTestId("avg-cs-stat")).not.toBeInTheDocument();
    expect(screen.queryByTestId("avg-vision-stat")).not.toBeInTheDocument();
    expect(screen.getByTestId("streak-pill-6001")).toHaveTextContent("1º");
  });

  it("jumps from a clicked streak pill in Overview to Matches and expands the matching game_id", async () => {
    const profile: PlayerProfile = {
      ...mockProfile,
      recent_matches: [
        makeMatch(5001, { champion_id: 103, champion_name: "Ahri", win: true }),
        makeMatch(5002, { champion_id: 238, champion_name: "Zed", win: false }),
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

    fireEvent.click(screen.getByTestId("streak-pill-5002"));
    expect(screen.getByTestId("profile-subpanel-matches")).toBeInTheDocument();
    const matchCard = await screen.findByTestId("match-item-5002");
    await waitFor(() => {
      expect(matchCard.querySelector("button.match-row-btn")).toHaveAttribute(
        "aria-expanded",
        "true"
      );
    });
  });
});
