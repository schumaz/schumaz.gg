import { memo, useMemo } from "react";
import type { RecentMatchInfo } from "../../types";
import { useTranslation } from "../../i18n";
import { computeArenaAnalytics, computeMatchAverages, computeWinLossStats, type WinLossStats } from "./profileHelpers";

interface ProfileMatchesFilterSummaryProps {
  filteredMatches: RecentMatchInfo[];
  winLossStats?: WinLossStats;
  activeMode: string;
  championSearch: string;
  onClearChampionSearch?: () => void;
}

export const ProfileMatchesFilterSummary = memo(function ProfileMatchesFilterSummary({
  filteredMatches,
  winLossStats,
  activeMode,
  championSearch,
  onClearChampionSearch,
}: ProfileMatchesFilterSummaryProps) {
  const { t } = useTranslation();
  const winLoss = useMemo(
    () => winLossStats ?? computeWinLossStats(filteredMatches),
    [winLossStats, filteredMatches]
  );
  const averages = useMemo(() => computeMatchAverages(filteredMatches), [filteredMatches]);
  const arena = useMemo(() => computeArenaAnalytics(filteredMatches), [filteredMatches]);

  const trimmedQuery = championSearch.trim();
  const matchedSingleChamp = useMemo(() => {
    if (!trimmedQuery || filteredMatches.length === 0) return "";
    const first = filteredMatches[0].champion_name;
    return filteredMatches.every((m) => m.champion_name === first) ? first : "";
  }, [trimmedQuery, filteredMatches]);
  const activeChampLabel = matchedSingleChamp || trimmedQuery;

  if (winLoss.total === 0 && !activeChampLabel) return null;

  const isArenaOnly = arena !== null && (activeMode === "arena" || arena.games === winLoss.total);
  const kdaDisplay = averages
    ? averages.kdaRatio === null
      ? t("profile.perfectKda")
      : t("profile.kdaRatio", { ratio: averages.kdaRatio.toFixed(2) })
    : null;

  return (
    <div className="matches-filter-summary-bar" data-testid="matches-filter-summary">
      {activeChampLabel && (
        <span className="matches-champ-filter-badge" data-testid="matches-active-champion-badge">
          <span>{activeChampLabel}</span>
          {onClearChampionSearch && (
            <button
              type="button"
              className="matches-champ-filter-clear"
              data-testid="matches-clear-champion-badge"
              aria-label={t("profile.clearChampionFilterAria", { champion: activeChampLabel })}
              onClick={onClearChampionSearch}
            >
              ×
            </button>
          )}
        </span>
      )}

      {winLoss.total > 0 && (
        <div className="matches-filter-kpis">
          {isArenaOnly && arena ? (
            <>
              <span className="matches-kpi-pill">
                <span className="matches-kpi-label">{t("profile.arenaTop4Label")}</span>
                <strong>{arena.top4Rate}%</strong>
              </span>
              <span className="matches-kpi-pill">
                <span className="matches-kpi-label">{t("profile.arenaAvgPlaceLabel")}</span>
                <strong>#{arena.avgPlacement.toFixed(1)}</strong>
              </span>
              <span className="matches-kpi-pill">
                <span className="matches-kpi-label">{t("profile.arenaFirstPlaceLabel")}</span>
                <strong>{arena.firstPlaceCount}</strong>
              </span>
            </>
          ) : (
            <span className="matches-kpi-pill">
              <strong className={winLoss.winRate >= 50 ? "is-win" : "is-loss"}>{winLoss.winRate}% WR</strong>
              <span className="matches-kpi-sub">
                {winLoss.wins}{t("profile.winShort")} {winLoss.losses}{t("profile.lossShort")}
              </span>
            </span>
          )}

          {kdaDisplay && (
            <span className="matches-kpi-pill">
              <span className="matches-kpi-label">{t("profile.colKda")}</span>
              <strong>{kdaDisplay}</strong>
            </span>
          )}

          {!isArenaOnly && averages?.avgCsPerMin !== null && averages?.avgCsPerMin !== undefined && (
            <span className="matches-kpi-pill">
              <span className="matches-kpi-label">{t("profile.detailCsPerMin")}</span>
              <strong>{averages.avgCsPerMin.toFixed(1)}</strong>
            </span>
          )}
        </div>
      )}
    </div>
  );
});
