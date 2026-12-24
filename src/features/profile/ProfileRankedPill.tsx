import { memo } from "react";
import type { RankedQueueStats } from "../../types";
import { useTranslation } from "../../i18n";
import { getRankedCrestUrl, getRankedMiniCrestUrl } from "./profileHelpers";

interface ProfileRankedPillProps {
  rank: RankedQueueStats;
}

function formatOptionalRank(label?: string, division?: string): string {
  const trimmed = (label ?? "").trim();
  if (!trimmed) return "";
  const div = (division ?? "").trim();
  return div ? `${trimmed} ${div}` : trimmed;
}

export const ProfileRankedPill = memo(function ProfileRankedPill({ rank }: ProfileRankedPillProps) {
  const { t } = useTranslation();

  const isUnranked = rank.tier === "UNRANKED";
  const totalRanked = rank.wins + rank.losses;
  const rankedWr = totalRanked > 0 ? Math.round((rank.wins / totalRanked) * 100) : 0;
  const rankDisplay = isUnranked
    ? t("profile.unranked")
    : `${rank.tier_label}${rank.division ? ` ${rank.division}` : ""}`;
  const lpLabel = t("profile.lpLabel");
  const winShort = t("profile.winShort");
  const lossShort = t("profile.lossShort");
  const lpBarPercent = Math.max(0, Math.min(100, rank.league_points));

  const peakDisplay = formatOptionalRank(rank.highest_tier_label, rank.highest_division);
  const prevDisplay = formatOptionalRank(
    rank.previous_season_tier_label,
    rank.previous_season_division
  );
  const historyParts: string[] = [];
  if (peakDisplay) historyParts.push(t("profile.peakRankShort", { rank: peakDisplay }));
  if (prevDisplay) historyParts.push(t("profile.prevSeasonRankShort", { rank: prevDisplay }));
  const showProvisional = Boolean(rank.is_provisional && (rank.provisional_games_remaining ?? 0) > 0);

  const tooltipBase = isUnranked
    ? `${rank.queue_label}: ${t("profile.unranked")}`
    : `${rank.queue_label}: ${rankDisplay} — ${rank.league_points} ${lpLabel} · ${rank.wins}${winShort} ${rank.losses}${lossShort} (${rankedWr}%)`;
  const tooltipText = historyParts.length > 0 ? `${tooltipBase} · ${historyParts.join(" · ")}` : tooltipBase;

  return (
    <div
      className={`ranked-pill ${isUnranked ? "unranked" : ""}`}
      data-testid={`ranked-pill-${rank.queue_type}`}
      title={tooltipText}
    >
      <div className="ranked-crest-wrap">
        <img
          src={getRankedCrestUrl(rank.tier)}
          alt={t("profile.rankIconAlt", { queue: rank.queue_label, rank: rankDisplay })}
          className={`ranked-crest-img ${isUnranked ? "unranked" : ""}`}
          decoding="async"
          onError={(e) => {
            const img = e.currentTarget;
            if (!img.dataset.fallbackUsed) {
              img.dataset.fallbackUsed = "1";
              img.src = getRankedMiniCrestUrl(rank.tier);
            } else {
              img.style.display = "none";
            }
          }}
        />
      </div>
      <div className="ranked-info">
        <div className="ranked-queue-top">
          <span className="ranked-queue-label">{rank.queue_label}</span>
          {showProvisional && (
            <span className="ranked-provisional-pill" data-testid={`ranked-provisional-${rank.queue_type}`}>
              {t("profile.provisionalShort", { remaining: rank.provisional_games_remaining ?? 0 })}
            </span>
          )}
        </div>
        <span className="ranked-tier-text">{rankDisplay}</span>
        {!isUnranked && (
          <>
            <span className="ranked-lp-meta">
              {rank.league_points} {lpLabel} · {rank.wins}
              {winShort} {rank.losses}
              {lossShort} ({rankedWr}%)
            </span>
            <div className="ranked-lp-bar-track" aria-hidden="true" data-testid={`ranked-lp-bar-${rank.queue_type}`}>
              <div className="ranked-lp-bar-fill" style={{ width: `${lpBarPercent}%` }} />
            </div>
          </>
        )}
        {historyParts.length > 0 && (
          <span className="ranked-history-meta" data-testid={`ranked-history-${rank.queue_type}`}>
            {historyParts.join(" · ")}
          </span>
        )}
      </div>
    </div>
  );
});
