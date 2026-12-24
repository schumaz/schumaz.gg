import { memo, useMemo } from "react";
import type { RecentMatchInfo } from "../../types";
import { useTranslation } from "../../i18n";
import { resolveCachedAssetUrl } from "../../utils/assets";
import {
  formatArenaPlacement,
  getOpenBuildAriaKey,
  type ArenaAnalytics,
  type CombatAnalytics,
  type HighlightedChampion,
  type MatchAverages,
  type ProfileChampionTarget,
  type WinLossStats,
} from "./profileHelpers";

interface ProfileRecentFormCardProps {
  filteredMatches: RecentMatchInfo[];
  winLossStats: WinLossStats;
  matchAverages: MatchAverages | null;
  combatAnalytics: CombatAnalytics;
  arenaAnalytics: ArenaAnalytics | null;
  highlightedChampion: HighlightedChampion | null;
  activeMode?: string;
  onOpenChampionBuild?: (target: ProfileChampionTarget) => void;
  onSelectStreakMatch?: (gameId: number) => void;
}

export const ProfileRecentFormCard = memo(function ProfileRecentFormCard({
  filteredMatches, winLossStats, matchAverages, combatAnalytics, arenaAnalytics,
  highlightedChampion, activeMode, onOpenChampionBuild, onSelectStreakMatch,
}: ProfileRecentFormCardProps) {
  const { t, locale, formatNumber } = useTranslation();
  const recentStreakMatches = useMemo(() => filteredMatches.filter((m) => !m.remake).slice(0, 10), [filteredMatches]);

  const isArenaMode = arenaAnalytics !== null && (activeMode === "arena" || arenaAnalytics.games === winLossStats.total);
  const donutRadius = 38;
  const donutCircumference = 2 * Math.PI * donutRadius;
  const donutRate = isArenaMode ? arenaAnalytics.top4Rate : winLossStats.winRate;
  const winArcLength = winLossStats.total > 0 ? (donutRate / 100) * donutCircumference : 0;

  const canOpenHighlight = Boolean(onOpenChampionBuild && highlightedChampion && highlightedChampion.championId > 0);
  const highlightTarget: ProfileChampionTarget | null = highlightedChampion
    ? {
        championId: highlightedChampion.championId, championName: highlightedChampion.name, championIconUrl: highlightedChampion.icon,
        ...(activeMode && activeMode !== "all" ? { gameModeKey: activeMode } : {}),
      }
    : null;
  const highlightLabel = canOpenHighlight && highlightTarget
    ? t(getOpenBuildAriaKey(highlightTarget.gameModeKey), { name: highlightTarget.championName })
    : undefined;

  const streak = combatAnalytics.currentStreak;
  const mk = combatAnalytics.multikills;
  const multikillBreakdown = [mk.penta > 0 ? `${mk.penta}P` : "", mk.quadra > 0 ? `${mk.quadra}Q` : "", mk.triple > 0 ? `${mk.triple}T` : "", mk.double > 0 ? `${mk.double}D` : ""].filter(Boolean).join(" · ");

  return (
    <section className="card profile-section-card profile-winloss-card" data-testid="winloss-chart-card">
      <div className="profile-card-header">
        <h3>{t("profile.winLossTitle")}</h3>
        <div className="overview-header-meta">
          {streak && streak.count >= 2 && (
            <span
              className={`overview-streak-badge ${streak.kind}`}
              data-testid="active-streak-badge"
            >
              {streak.kind === "win"
                ? t("profile.winStreakShort", { count: streak.count })
                : t("profile.lossStreakShort", { count: streak.count })}
            </span>
          )}
          <span className="profile-card-subtitle">
            {winLossStats.total}{" "}
            {winLossStats.total === 1 ? t("common.gamesSingular") : t("common.gamesPlural")}
          </span>
        </div>
      </div>

      {winLossStats.total > 0 ? (
        <div className="overview-form-body">
          <div className="winloss-overview">
            <div className="winloss-donut-wrap">
              <svg
                viewBox="0 0 100 100"
                className="winloss-donut-svg"
                data-testid="winloss-donut-svg"
                role="img"
                aria-label={t("profile.winRateAria", {
                  rate: donutRate,
                  wins: winLossStats.wins,
                  losses: winLossStats.losses,
                })}
              >
                <circle cx="50" cy="50" r={donutRadius} fill="transparent" stroke="var(--accent-danger)" strokeOpacity="0.35" strokeWidth="10" />
                <circle cx="50" cy="50" r={donutRadius} fill="transparent" stroke="var(--accent-success)" strokeWidth="10" strokeDasharray={`${winArcLength} ${donutCircumference}`} strokeLinecap="round" transform="rotate(-90 50 50)" />
                <text x="50" y="48" textAnchor="middle" className="donut-center-value">{donutRate}%</text>
                <text x="50" y="62" textAnchor="middle" className="donut-center-label">
                  {isArenaMode ? t("profile.arenaTop4Label") : t("profile.winRateLabel")}
                </text>
              </svg>
            </div>

            <div className="winloss-metrics">
              <div className="winloss-wl-row">
                <div className="winloss-stat-line">
                  <span className="winloss-dot win" />
                  <span>{t("profile.winsLabel")}</span>
                  <strong data-testid="win-count">{winLossStats.wins}</strong>
                </div>
                <div className="winloss-stat-line">
                  <span className="winloss-dot loss" />
                  <span>{t("profile.lossesLabel")}</span>
                  <strong data-testid="loss-count">{winLossStats.losses}</strong>
                </div>
              </div>
              {highlightedChampion && highlightTarget && (
                <button
                  type="button"
                  className={`highlighted-champ-box highlighted-champ-btn${canOpenHighlight ? " is-clickable" : ""}`}
                  disabled={!canOpenHighlight}
                  aria-label={highlightLabel}
                  title={highlightLabel}
                  onClick={canOpenHighlight ? () => onOpenChampionBuild?.(highlightTarget) : undefined}
                  data-testid="highlighted-champion"
                >
                  {highlightedChampion.icon && (
                    <div className="dd-icon-frame highlighted-champ-frame">
                      <img src={resolveCachedAssetUrl(highlightedChampion.icon)} alt={highlightedChampion.name} className="highlighted-champ-icon" decoding="async" />
                    </div>
                  )}
                  <div className="highlighted-champ-text">
                    <span className="highlighted-label">{t("profile.highlightLabel")}</span>
                    <strong>{highlightedChampion.name}</strong>
                    <span className="highlighted-sub">
                      {t("profile.highlightSub", {
                        games: highlightedChampion.games,
                        wr: Math.round((highlightedChampion.wins / highlightedChampion.games) * 100),
                      })}
                    </span>
                  </div>
                </button>
              )}
            </div>
          </div>

          {isArenaMode && arenaAnalytics && (
            <div className="overview-kpi-grid is-arena" data-testid="arena-metrics-strip">
              <div className="overview-kpi-tile" data-testid="arena-avg-place-stat">
                <span className="winloss-avg-label">{t("profile.arenaAvgPlaceLabel")}</span>
                <strong className="winloss-avg-value">#{arenaAnalytics.avgPlacement.toFixed(1)}</strong>
              </div>
              <div className="overview-kpi-tile" data-testid="arena-top4-stat">
                <span className="winloss-avg-label">{t("profile.arenaTop4Label")}</span>
                <strong className="winloss-avg-value">{arenaAnalytics.top4Rate}%</strong>
              </div>
              <div className="overview-kpi-tile" data-testid="arena-first-stat">
                <span className="winloss-avg-label">{t("profile.arenaFirstPlaceLabel")}</span>
                <strong className="winloss-avg-value">{arenaAnalytics.firstPlaceCount}</strong>
              </div>
            </div>
          )}

          {matchAverages && (
            <div className="winloss-averages-strip" data-testid="winloss-averages">
              <div className="winloss-avg-item" data-testid="avg-kda-stat">
                <span className="winloss-avg-label">{t("profile.avgKdaLabel")}</span>
                <div className="winloss-avg-values">
                  <strong className="winloss-avg-value">
                    {matchAverages.kdaRatio === null
                      ? t("profile.perfectKda")
                      : t("profile.kdaRatio", { ratio: matchAverages.kdaRatio.toFixed(2) })}
                  </strong>
                  <span className="winloss-avg-sub">
                    {matchAverages.avgKills.toFixed(1)}/{matchAverages.avgDeaths.toFixed(1)}/{matchAverages.avgAssists.toFixed(1)}
                  </span>
                </div>
              </div>
              {matchAverages.avgCsPerMin !== null && (
                <div className="winloss-avg-item" data-testid="avg-cs-stat">
                  <span className="winloss-avg-label">{t("profile.avgCsPerMinLabel")}</span>
                  <strong className="winloss-avg-value">{matchAverages.avgCsPerMin.toFixed(1)}</strong>
                </div>
              )}
              {combatAnalytics.avgDamagePerMin !== null && (
                <div className="winloss-avg-item" data-testid="avg-dmg-stat">
                  <span className="winloss-avg-label">{t("profile.avgDamagePerMinLabel")}</span>
                  <strong className="winloss-avg-value">{formatNumber(Math.round(combatAnalytics.avgDamagePerMin))}</strong>
                </div>
              )}
              {!isArenaMode && combatAnalytics.avgVisionPerMin !== null && (
                <div className="winloss-avg-item" data-testid="avg-vision-stat">
                  <span className="winloss-avg-label">{t("profile.avgVisionPerMinLabel")}</span>
                  <strong className="winloss-avg-value">{combatAnalytics.avgVisionPerMin.toFixed(1)}</strong>
                </div>
              )}
              {!isArenaMode && mk.total > 0 && (
                <div className="winloss-avg-item" data-testid="multikills-badge" title={multikillBreakdown}>
                  <span className="winloss-avg-label">{t("profile.multikillsLabel")}</span>
                  <strong className="winloss-avg-value">{multikillBreakdown}</strong>
                </div>
              )}
            </div>
          )}

          <div className="recent-streak-block" data-testid="recent-streak">
            <span className="recent-streak-label">{t("profile.recentStreak")}</span>
            <div className="recent-streak-pills">
              {recentStreakMatches.map((m) => {
                const resultLabel = m.win ? t("profile.victory") : t("profile.defeat");
                const pillText =
                  m.game_mode_key === "arena" && m.arena_placement
                    ? formatArenaPlacement(m.arena_placement, locale)
                    : m.win
                      ? t("profile.winShort")
                      : t("profile.lossShort");
                return (
                  <button
                    key={m.game_id}
                    type="button"
                    className={`streak-pill ${m.win ? "win" : "loss"}`}
                    data-testid={`streak-pill-${m.game_id}`}
                    title={`${m.champion_name} (${m.kills}/${m.deaths}/${m.assists}) — ${resultLabel}`}
                    aria-label={t("profile.streakPillAria", {
                      champion: m.champion_name,
                      kills: m.kills,
                      deaths: m.deaths,
                      assists: m.assists,
                      result: resultLabel,
                    })}
                    disabled={!onSelectStreakMatch}
                    onClick={() => onSelectStreakMatch?.(m.game_id)}
                  >
                    {pillText}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      ) : (
        <p className="text-muted">{t("profile.noMatchesFilter")}</p>
      )}
    </section>
  );
});
