import { memo, useMemo } from "react";
import type { RecentMatchInfo } from "../../types";
import { useTranslation } from "../../i18n";
import { resolveCachedAssetUrl } from "../../utils/assets";
import { formatArenaPlacement } from "./profileHelpers";

interface ProfileOverviewLatestMatchesCardProps {
  recentMatches: RecentMatchInfo[];
  onGoToMatches?: () => void;
  onSelectMatch?: (gameId: number) => void;
}

export const ProfileOverviewLatestMatchesCard = memo(function ProfileOverviewLatestMatchesCard({
  recentMatches,
  onGoToMatches,
  onSelectMatch,
}: ProfileOverviewLatestMatchesCardProps) {
  const { t, locale } = useTranslation();
  const latestMatches = useMemo(() => recentMatches.slice(0, 3), [recentMatches]);

  return (
    <section
      className="card profile-section-card profile-latest-matches-card"
      data-testid="overview-latest-matches"
    >
      <div className="profile-card-header">
        <h3>{t("profile.latestMatchesMiniTitle")}</h3>
        {onGoToMatches && (
          <button
            type="button"
            className="overview-link-btn"
            data-testid="overview-go-matches-btn"
            onClick={onGoToMatches}
          >
            {t("profile.viewAllMatches")}
          </button>
        )}
      </div>

      {latestMatches.length > 0 ? (
        <div className="overview-latest-list">
          {latestMatches.map((m) => {
            const tag = m.remake
              ? t("profile.remake")
              : m.game_mode_key === "arena" && m.arena_placement
                ? formatArenaPlacement(m.arena_placement, locale)
                : m.win
                  ? t("profile.winShort")
                  : t("profile.lossShort");
            const tone = m.remake ? "remake" : m.win ? "win" : "loss";
            const mins = m.game_duration_secs > 0 ? Math.max(1, Math.round(m.game_duration_secs / 60)) : 0;

            return (
              <button
                key={m.game_id}
                type="button"
                className={`overview-latest-row ${tone}`}
                data-testid={`overview-latest-match-${m.game_id}`}
                disabled={!onSelectMatch}
                onClick={() => onSelectMatch?.(m.game_id)}
              >
                {m.champion_icon_url ? (
                  <img
                    src={resolveCachedAssetUrl(m.champion_icon_url)}
                    alt={m.champion_name}
                    className="overview-latest-icon"
                    decoding="async"
                  />
                ) : (
                  <div className="overview-latest-placeholder">{m.champion_name.charAt(0)}</div>
                )}
                <div className="overview-latest-meta">
                  <span className="overview-latest-champ">{m.champion_name}</span>
                  <span className="overview-latest-mode">
                    {m.game_mode_label}
                    {mins > 0 ? ` · ${mins}m` : ""}
                  </span>
                </div>
                <span className="overview-latest-kda">
                  {m.kills}/{m.deaths}/{m.assists}
                </span>
                <span className={`overview-latest-tag ${tone}`}>{tag}</span>
              </button>
            );
          })}
        </div>
      ) : (
        <p className="text-muted">{t("profile.noMatchesFilter")}</p>
      )}
    </section>
  );
});
