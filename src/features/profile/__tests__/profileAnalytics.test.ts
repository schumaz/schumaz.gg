import { describe, expect, it } from "vitest";
import type { ArenaTierListResponse, ProfileChampionMeta, RankedTierListResponse, RecentMatchInfo } from "../../../types";
import {
  computeArenaAnalytics,
  computeCombatAnalytics,
  computeLaneDistribution,
  computeRecentChampionPool,
  mergeProfileChampionMeta,
  resolveChampionMetaTierForMode,
} from "../profileHelpers";

function makeMatch(overrides: Partial<RecentMatchInfo> = {}): RecentMatchInfo {
  return {
    game_id: 1,
    queue_id: 420,
    game_mode_key: "ranked_solo",
    game_mode_label: "Solo/Duo",
    lane: "mid",
    champion_id: 103,
    champion_name: "Ahri",
    champion_icon_url: "https://ddragon.leagueoflegends.com/cdn/16.24.1/img/champion/Ahri.png",
    win: true,
    remake: false,
    arena_placement: null,
    kills: 8,
    deaths: 2,
    assists: 6,
    cs: 180,
    game_duration_secs: 1800,
    game_creation_ms: 1_700_000_000_000,
    spell1_id: 4,
    spell1_icon_url: "",
    spell2_id: 14,
    spell2_icon_url: "",
    item_ids: [3089, 0, 0, 0, 0, 0],
    item_icon_urls: ["", "", "", "", "", ""],
    gold_earned: 12000,
    total_damage_dealt_to_champions: 24000,
    vision_score: 30,
    wards_placed: 10,
    champ_level: 16,
    double_kills: 0,
    triple_kills: 0,
    quadra_kills: 0,
    penta_kills: 0,
    ...overrides,
  };
}

describe("profileAnalytics", () => {
  it("computes combat averages, multikills, and active streak while excluding remakes and ARAM/Arena vision", () => {
    expect(computeCombatAnalytics([makeMatch({ remake: true })])).toEqual({
      countedGames: 0,
      avgDamagePerMin: null,
      avgGoldPerMin: null,
      avgVisionPerMin: null,
      multikills: { double: 0, triple: 0, quadra: 0, penta: 0, total: 0 },
      currentStreak: null,
    });

    const matches = [
      makeMatch({ game_id: 1, win: true, remake: true, double_kills: 5 }),
      makeMatch({ game_id: 2, win: true, game_duration_secs: 1200, total_damage_dealt_to_champions: 20000, gold_earned: 10000, vision_score: 20, double_kills: 1, triple_kills: 1 }),
      makeMatch({ game_id: 3, win: true, game_mode_key: "aram", game_duration_secs: 600, total_damage_dealt_to_champions: 12000, gold_earned: 6000, vision_score: 0, quadra_kills: 1 }),
      makeMatch({ game_id: 4, win: false, game_duration_secs: 1800, total_damage_dealt_to_champions: 27000, gold_earned: 13500, vision_score: 45, penta_kills: 1 }),
    ];

    const stats = computeCombatAnalytics(matches);
    expect(stats.countedGames).toBe(3);
    expect(stats.avgDamagePerMin).toBeCloseTo((1000 + 1200 + 900) / 3, 4);
    expect(stats.avgGoldPerMin).toBeCloseTo((500 + 600 + 450) / 3, 4);
    expect(stats.avgVisionPerMin).toBeCloseTo((1.0 + 1.5) / 2, 4);
    expect(stats.multikills).toEqual({ double: 1, triple: 1, quadra: 1, penta: 1, total: 4 });
    expect(stats.currentStreak).toEqual({ kind: "win", count: 2 });

    const lossStreak = computeCombatAnalytics([
      makeMatch({ game_id: 10, win: false }),
      makeMatch({ game_id: 11, win: false }),
      makeMatch({ game_id: 12, win: true }),
    ]);
    expect(lossStreak.currentStreak).toEqual({ kind: "loss", count: 2 });
  });

  it("computes dedicated Arena placement metrics and returns null when no valid Arena matches exist", () => {
    expect(computeArenaAnalytics([makeMatch({ game_mode_key: "ranked_solo" })])).toBeNull();
    expect(
      computeArenaAnalytics([
        makeMatch({ game_mode_key: "arena", arena_placement: 1, remake: true }),
        makeMatch({ game_mode_key: "arena", arena_placement: 0 }),
      ])
    ).toBeNull();

    const arena = computeArenaAnalytics([
      makeMatch({ game_id: 1, game_mode_key: "arena", arena_placement: 1, win: true }),
      makeMatch({ game_id: 2, game_mode_key: "arena", arena_placement: 2, win: true }),
      makeMatch({ game_id: 3, game_mode_key: "arena", arena_placement: 4, win: true }),
      makeMatch({ game_id: 4, game_mode_key: "arena", arena_placement: 6, win: false }),
      makeMatch({ game_id: 5, game_mode_key: "ranked_solo", arena_placement: 1 }),
    ]);

    expect(arena).toEqual({
      games: 4,
      avgPlacement: 3.25,
      top4Count: 3,
      top4Rate: 75,
      firstPlaceCount: 1,
      firstPlaceRate: 25,
    });
  });

  it("computes Top 5 recent champion pool with deterministic tie-breaking, perfect KDA, and Arena CS exclusion", () => {
    const matches = [
      makeMatch({ champion_id: 103, champion_name: "Ahri", win: true, kills: 10, deaths: 2, assists: 6, cs: 210, game_duration_secs: 1800 }),
      makeMatch({ champion_id: 103, champion_name: "Ahri", win: false, kills: 4, deaths: 4, assists: 4, cs: 150, game_duration_secs: 1800 }),
      makeMatch({ champion_id: 238, champion_name: "Zed", win: true, kills: 9, deaths: 0, assists: 3, game_mode_key: "arena" }),
      makeMatch({ champion_id: 238, champion_name: "Zed", win: true, kills: 5, deaths: 0, assists: 2, game_mode_key: "arena" }),
      makeMatch({ champion_id: 1, champion_name: "Annie", win: true, kills: 6, deaths: 2, assists: 6 }),
      makeMatch({ champion_id: 2, champion_name: "Olaf", win: true, kills: 4, deaths: 2, assists: 4 }),
      makeMatch({ champion_id: 3, champion_name: "Galio", win: false, kills: 2, deaths: 4, assists: 8 }),
      makeMatch({ champion_id: 4, champion_name: "Twisted Fate", win: false, kills: 1, deaths: 5, assists: 3 }),
      makeMatch({ champion_id: 5, champion_name: "Xin Zhao", remake: true }),
    ];

    const pool = computeRecentChampionPool(matches, 5);
    expect(pool.map((c) => c.championId)).toEqual([238, 103, 1, 2, 3]);
    expect(pool[0]).toMatchObject({
      championId: 238,
      games: 2,
      wins: 2,
      winRate: 100,
      kdaRatio: null,
      avgCsPerMin: null,
      primaryGameModeKey: "arena",
    });
    expect(pool[1].winRate).toBe(50);
    expect(pool[1].kdaRatio).toBeCloseTo((14 + 10) / 6, 4);
    expect(pool[1].avgCsPerMin).toBeCloseTo((7 + 5) / 2, 4);
  });

  it("computes Summoner's Rift lane distribution and ignores ARAM, Arena, remakes, and unknown lanes", () => {
    const dist = computeLaneDistribution([
      makeMatch({ lane: "mid", win: true }),
      makeMatch({ lane: "MID", win: false }),
      makeMatch({ lane: "top", win: true }),
      makeMatch({ lane: "jungle", win: false }),
      makeMatch({ lane: "mid", remake: true }),
      makeMatch({ lane: "mid", game_mode_key: "aram" }),
      makeMatch({ lane: "top", game_mode_key: "arena" }),
      makeMatch({ lane: "" }),
    ]);

    expect(dist).toEqual([
      { lane: "mid", games: 2, wins: 1, winRate: 50, sharePercent: 50 },
      { lane: "top", games: 1, wins: 1, winRate: 100, sharePercent: 25 },
      { lane: "jungle", games: 1, wins: 0, winRate: 0, sharePercent: 25 },
    ]);
  });

  it("merges RAM meta snapshot, live Ranked/Arena/ARAM tier lists, and favorites with mode-aware resolution", () => {
    const ramMetaSummary: ProfileChampionMeta[] = [
      { champion_id: 103, ranked_tier: 2, ranked_rank: 15, ranked_lane: "mid", arena_tier: 3, arena_rank: 40, aram_tier: 1, aram_mayhem_tier: 1 },
      { champion_id: 81, ranked_tier: 3, ranked_rank: 30, ranked_lane: "adc", arena_tier: null, arena_rank: null, aram_tier: 2, aram_mayhem_tier: null },
    ];
    const rankedTierData: RankedTierListResponse = {
      region: "global", tier: "emerald_plus", active_patch: "16.24", available_patches: ["16.24"],
      patch_fallback_applied: false, patch_protection_remaining_hours: null,
      champions: [
        { id: 103, key: "Ahri", name: "Ahri", icon_url: "", lane: "support", tier: 2, rank: 10, overall_rank: 30, win_rate: 50, pick_rate: 2, ban_rate: 1, role_rate: 10 },
        { id: 103, key: "Ahri", name: "Ahri", icon_url: "", lane: "mid", tier: -1, rank: 2, overall_rank: 2, win_rate: 53, pick_rate: 10, ban_rate: 5, role_rate: 90 },
      ],
    };
    const arenaTierData: ArenaTierListResponse = {
      active_patch: "16.24", available_patches: ["16.24"], patch_fallback_applied: false, patch_protection_remaining_hours: null,
      champions: [
        { id: 103, key: "Ahri", name: "Ahri", icon_url: "", tier: 1, rank: 4, win_rate: 55, first_place_rate: 18, avg_placement: 3.1, pick_rate: 8, ban_rate: 2, play: 500 },
      ],
    };

    const merged = mergeProfileChampionMeta({
      ramMetaSummary,
      rankedTierData,
      arenaTierData,
      aramTierLists: {
        aram: [{ id: 81, key: "Ezreal", name: "Ezreal", icon_url: "", tier: 0, rank: 1, win_rate: 54, pick_rate: 12 }],
        aram_mayhem: [{ id: 103, key: "Ahri", name: "Ahri", icon_url: "", tier: 7, rank: 50, win_rate: 47, pick_rate: 4 }],
      },
      favoriteChampionIds: new Set([103, 999]),
    });

    const ahri = merged.get(103)!;
    expect(ahri).toEqual({
      championId: 103, isFavorite: true, rankedTier: 0, rankedRank: 2, rankedLane: "mid",
      arenaTier: 1, arenaRank: 4, aramTier: 1, aramMayhemTier: 4, bestTier: 0, isInMeta: true,
    });
    expect(resolveChampionMetaTierForMode(ahri, "ranked_solo")).toBe(0);
    expect(resolveChampionMetaTierForMode(ahri, "arena")).toBe(1);
    expect(resolveChampionMetaTierForMode(ahri, "aram")).toBe(1);
    expect(resolveChampionMetaTierForMode(ahri, "aram_mayhem")).toBe(4);
    expect(resolveChampionMetaTierForMode(ahri, "all")).toBe(0);

    const ezreal = merged.get(81)!;
    expect(ezreal.aramTier).toBe(0);
    expect(ezreal.bestTier).toBe(0);
    expect(ezreal.isInMeta).toBe(true);
    expect(resolveChampionMetaTierForMode(ezreal, "aram_mayhem")).toBe(0);

    const favOnly = merged.get(999)!;
    expect(favOnly.isFavorite).toBe(true);
    expect(favOnly.bestTier).toBeNull();
    expect(favOnly.isInMeta).toBe(false);
  });
});
