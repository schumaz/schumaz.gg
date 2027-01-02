import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import App from "../../../App";
import { defaultAppInvokeMock, mockAhriBuild, resetMockAppSettings } from "../../../__tests__/appTestFixtures";
import { resolveChampionShortcutDestination } from "../../../utils/championRouting";
import { mockProfile, mockSummoner } from "./profileFixtures";
import { make5v5ScoreboardDetail, makeScoreboardParticipant } from "./scoreboardFixtures";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn().mockImplementation((cmd: string, args?: Record<string, unknown>) =>
    defaultAppInvokeMock(cmd, args)
  ),
  convertFileSrc: vi.fn((p: string, proto = "asset") => `${proto}://localhost/${p}`),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn().mockImplementation(() => Promise.resolve(() => {})),
}));

function setupProfileAppInvoke(scoreboards: Record<number, ReturnType<typeof make5v5ScoreboardDetail>>) {
  const customProfile = {
    ...mockProfile,
    recent_matches: [
      { ...mockProfile.recent_matches[0], game_id: 3001, queue_id: 1700, game_mode_key: "arena", game_mode_label: "Arena", arena_placement: 1 },
      { ...mockProfile.recent_matches[0], game_id: 3002, queue_id: 450, game_mode_key: "aram", game_mode_label: "ARAM" },
      { ...mockProfile.recent_matches[0], game_id: 3003, queue_id: 2400, game_mode_key: "aram_mayhem", game_mode_label: "ARAM Mayhem" },
      { ...mockProfile.recent_matches[0], game_id: 3004, queue_id: 420, game_mode_key: "ranked_solo", game_mode_label: "Solo/Duo" },
    ],
  };

  vi.mocked(invoke).mockImplementation((cmd: string, args?: unknown) => {
    const payload = args as Record<string, unknown> | undefined;
    if (cmd === "get_summoner_status") return Promise.resolve(mockSummoner);
    if (cmd === "get_cached_player_profile") {
      return Promise.resolve({ profile: customProfile, createdAtUnix: 1700000000, isStale: false });
    }
    if (cmd === "get_player_profile") return Promise.resolve(customProfile);
    if (cmd === "get_match_scoreboard_detail") {
      return Promise.resolve(scoreboards[Number(payload?.gameId)] ?? make5v5ScoreboardDetail(1000));
    }
    if (cmd === "get_arena_tier_list") return Promise.resolve({ patch: "16.22", champions: [] });
    if (cmd === "get_arena_champion_build") {
      return Promise.resolve({ ...mockAhriBuild, champion_id: 238, champion_name: "Zed", active_position: "", supports_runes: false, rune_pages: [] });
    }
    if (cmd === "get_aram_tier_list") {
      return Promise.resolve([
        { id: 238, key: "zed", name: "Zed", icon_url: "https://ddragon.leagueoflegends.com/cdn/16.22.1/img/champion/Zed.png", tier: 1, rank: 4, win_rate: 52.1, pick_rate: 4.5 },
      ]);
    }
    if (cmd === "get_aram_mayhem_augments") {
      return Promise.resolve([
        { id: 701, name: "Symphony of War", desc: "Extra stats.", icon_url: "", tier: 0, rarity: 4, pick_rate: 12.3, win_rate: 56.0, play: 200, win: 112 },
      ]);
    }
    if (cmd === "get_ranked_tier_list") return Promise.resolve({ patch: "16.22", region: "global", tier: "emerald_plus", champions: [] });
    if (cmd === "get_ranked_champion_build") {
      return Promise.resolve({ ...mockAhriBuild, champion_id: 238, champion_name: "Zed", active_position: "mid" });
    }
    return defaultAppInvokeMock(cmd, payload);
  });
}

describe("MED-07b — Contextual Scoreboard Champion Routing", () => {
  beforeEach(() => {
    localStorage.clear();
    resetMockAppSettings();
    vi.restoreAllMocks();
  });

  it("maps gameModeKey to arena, aram, aram_mayhem, or ranked", () => {
    expect(resolveChampionShortcutDestination("arena")).toEqual({ tab: "arena" });
    expect(resolveChampionShortcutDestination("aram")).toEqual({ tab: "aram", aramMode: "aram" });
    expect(resolveChampionShortcutDestination("aram_mayhem")).toEqual({ tab: "aram", aramMode: "aram_mayhem" });
    expect(resolveChampionShortcutDestination("ranked_solo")).toEqual({ tab: "ranked" });
    expect(resolveChampionShortcutDestination("normal")).toEqual({ tab: "ranked" });
    expect(resolveChampionShortcutDestination("swiftplay")).toEqual({ tab: "ranked" });
    expect(resolveChampionShortcutDestination(undefined)).toEqual({ tab: "ranked" });
  });

  it("routes Arena, ARAM, ARAM Mayhem, and Summoner's Rift scoreboard clicks to their matching tabs", async () => {
    const zedParticipant = makeScoreboardParticipant({ participant_id: 9, champion_id: 238, champion_name: "Zed" });
    const base = make5v5ScoreboardDetail(3004);
    const makeTeamDetail = (gameId: number, modeKey: string) => ({
      ...base,
      game_id: gameId,
      game_mode_key: modeKey,
      teams: [{ ...(base.teams ?? [])[0], participants: [zedParticipant] }],
    });

    setupProfileAppInvoke({
      3001: {
        ...base,
        game_id: 3001,
        queue_id: 1700,
        game_mode_key: "arena",
        is_arena: true,
        teams: [],
        arena_teams: [{ subteam_id: 1, placement: 1, win: true, total_kills: 8, total_deaths: 2, total_assists: 4, total_damage: 30000, participants: [zedParticipant] }],
      },
      3002: makeTeamDetail(3002, "aram"),
      3003: makeTeamDetail(3003, "aram_mayhem"),
      3004: makeTeamDetail(3004, "ranked_solo"),
    });

    render(<App />);
    await waitFor(() => expect(screen.getByTestId("profile-subtab-matches")).toBeInTheDocument());
    fireEvent.click(screen.getByTestId("profile-subtab-matches"));
    await waitFor(() => expect(screen.getByTestId("match-item-3001")).toBeInTheDocument());

    const clickScoreboardChamp = async (gameId: number) => {
      fireEvent.click(screen.getByRole("button", { name: "Perfil" }));
      await waitFor(() => expect(screen.getByTestId("view-profile")).toHaveClass("active-tab"));
      fireEvent.click(screen.getByTestId(`match-item-${gameId}`).querySelector("button.match-row-btn")!);
      await waitFor(() => expect(screen.getByTestId("scoreboard-champ-btn-9")).toBeInTheDocument());
      await act(async () => {
        fireEvent.click(screen.getByTestId("scoreboard-champ-btn-9"));
      });
    };

    await clickScoreboardChamp(3001);
    await waitFor(() => expect(screen.getByTestId("view-arena")).toHaveClass("active-tab"));
    expect(screen.getByTestId("arena-champion-detail")).toBeInTheDocument();
    expect(invoke).toHaveBeenCalledWith("get_arena_champion_build", expect.objectContaining({ championId: 238 }), undefined);

    await clickScoreboardChamp(3002);
    await waitFor(() => expect(screen.getByTestId("view-aram")).toHaveClass("active-tab"));
    expect(screen.getByTestId("aram-classic-champion-detail")).toBeInTheDocument();
    expect(invoke).toHaveBeenCalledWith("get_aram_champion_build", expect.objectContaining({ championId: 238, mode: "aram" }), undefined);

    await clickScoreboardChamp(3003);
    await waitFor(() => expect(screen.getByTestId("view-aram")).toHaveClass("active-tab"));
    expect(screen.getByTestId("aram-mayhem-view")).toBeInTheDocument();
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("get_aram_mayhem_augments", { championKey: "zed" }, undefined));

    await clickScoreboardChamp(3004);
    await waitFor(() => expect(screen.getByTestId("view-ranked")).toHaveClass("active-tab"));
    expect(screen.getByTestId("ranked-champion-detail")).toBeInTheDocument();
    expect(invoke).toHaveBeenCalledWith("get_ranked_champion_build", expect.objectContaining({ championId: 238, position: null }), undefined);
  });
});
