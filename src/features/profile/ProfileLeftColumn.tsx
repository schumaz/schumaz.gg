import { memo, useMemo } from "react";
import { PlayerProfile, RecentMatchInfo } from "../../types";
import { useTranslation } from "../../i18n";
import { resolveCachedAssetUrl } from "../../utils/assets";
import {
  computeMatchAverages,
  getOpenBuildAriaKey,
  HighlightedChampion,
  type ProfileChampionTarget,
  WinLossStats,
} from "./profileHelpers";
import { ProfileTopMasteriesCard } from "./ProfileTopMasteriesCard";

interface ProfileLeftColumnProps {
  profile: PlayerProfile | null;
  filteredMatches: RecentMatchInfo[];
  winLossStats: WinLossStats;
  highlightedChampion: HighlightedChampion | null;
  activeMode?: string;
  allMasteriesCount?: number;
  onOpenAllMasteries?: () => void;
  onOpenChampionBuild?: (target: ProfileChampionTarget) => void;
  onSelectStreakMatch?: (gameId: number) => void;
}

export const ProfileLeftColumn = memo(function ProfileLeftColumn({
  profile,
  filteredMatches,
  winLossStats,
  highlightedChampion,
  activeMode,
  allMasteriesCount,
  onOpenAllMasteries,
  onOpenChampionBuild,
  onSelectStreakMatch,
}: ProfileLeftColumnProps) {
  const { t } = useTranslation();
  const matchAverages = useMemo(() => computeMatchAverages(filteredMatches), [filteredMatches]);
  const recentStreakMatches = useMemo(
    () => filteredMatches.filter((m) => !m.remake).slice(0, 10),
    [filteredMatches]
  );

  const donutRadius = 38;
  const donutCircumference = 2 * Math.PI * donutRadius;
  const winArcLength =
    winLossStats.total > 0 ? (winLossStats.wins / winLossStats.total) * donutCircumference : 0;

  const getBuildButtonProps = (baseClassName: string, target: ProfileChampionTarget) => {
    const canOpen = Boolean(onOpenChampionBuild && target.championId > 0);
    const label = canOpen
      ? t(getOpenBuildAriaKey(target.gameModeKey), { name: target.championName })
      : undefined;
    return {
      type: "button" as const,
      className: `${baseClassName}${canOpen ? " is-clickable" : ""}`,
      disabled: !canOpen,
      "aria-label": label,
      title: label,
      onClick: canOpen ? () => onOpenChampionBuild?.(target) : undefined,
    };
  };

  return (
    <div className="profile-col profile-col-left">
      <section
        className="card profile-section-card profile-winloss-card"
        data-testid="winloss-chart-card"
      >
        <div className="profile-card-header">
          <h3>{t("profile.winLossTitle")}</h3>
          <span className="profile-card-subtitle">
            {winLossStats.total}{" "}
            {winLossStats.total === 1 ? t("common.gamesSingular") : t("common.gamesPlural")}
          </span>
        </div>

        {winLossStats.total > 0 ? (
          <>
            <div className="winloss-overview">
              <div className="winloss-donut-wrap">
                <svg
                  viewBox="0 0 100 100"
                  className="winloss-donut-svg"
                  data-testid="winloss-donut-svg"
                  role="img"
                  aria-label={t("profile.winRateAria", {
                    rate: winLossStats.winRate,
                    wins: winLossStats.wins,
                    losses: winLossStats.losses,
                  })}
                >
                  <circle cx="50" cy="50" r={donutRadius} fill="transparent" stroke="var(--accent-danger)" strokeOpacity="0.35" strokeWidth="10" />
                  <circle cx="50" cy="50" r={donutRadius} fill="transparent" stroke="var(--accent-success)" strokeWidth="10" strokeDasharray={`${winArcLength} ${donutCircumference}`} strokeLinecap="round" transform="rotate(-90 50 50)" />
                  <text x="50" y="48" textAnchor="middle" className="donut-center-value">{winLossStats.winRate}%</text>
                  <text x="50" y="62" textAnchor="middle" className="donut-center-label">{t("profile.winRateLabel")}</text>
                </svg>
              </div>

              <div className="winloss-metrics">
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
                {highlightedChampion && (
                  <button
                    {...getBuildButtonProps("highlighted-champ-box highlighted-champ-btn", {
                      championId: highlightedChampion.championId,
                      championName: highlightedChampion.name,
                      championIconUrl: highlightedChampion.icon,
                      ...(activeMode && activeMode !== "all" ? { gameModeKey: activeMode } : {}),
                    })}
                    data-testid="highlighted-champion"
                  >
                    {highlightedChampion.icon && (
                      <div className="dd-icon-frame highlighted-champ-frame">
                        <img
                          src={resolveCachedAssetUrl(highlightedChampion.icon)}
                          alt={highlightedChampion.name}
                          className="highlighted-champ-icon"
                          decoding="async"
                        />
                      </div>
                    )}
                    <div className="highlighted-champ-text">
                      <span className="highlighted-label">{t("profile.highlightLabel")}</span>
                      <strong>{highlightedChampion.name}</strong>
                      <span className="highlighted-sub">
                        {t("profile.highlightSub", {
                          games: highlightedChampion.games,
                          wr: Math.round(
                            (highlightedChampion.wins / highlightedChampion.games) * 100
                          ),
                        })}
                      </span>
                    </div>
                  </button>
                )}
              </div>
            </div>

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
              </div>
            )}

            <div className="recent-streak-block" data-testid="recent-streak">
              <span className="recent-streak-label">{t("profile.recentStreak")}</span>
              <div className="recent-streak-pills">
                {recentStreakMatches.map((m) => {
                  const resultLabel = m.win ? t("profile.victory") : t("profile.defeat");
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
                      {m.win ? t("profile.winShort") : t("profile.lossShort")}
                    </button>
                  );
                })}
              </div>
            </div>
          </>
        ) : (
          <p className="text-muted">{t("profile.noMatchesFilter")}</p>
        )}
      </section>

      <ProfileTopMasteriesCard
        profile={profile}
        allMasteriesCount={allMasteriesCount}
        onOpenAllMasteries={onOpenAllMasteries}
        onOpenChampionBuild={onOpenChampionBuild}
      />
    </div>
  );
});
