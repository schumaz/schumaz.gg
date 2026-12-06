import { memo, useCallback, useEffect, useRef, useState } from "react";
import { PlayerProfile, SummonerInfo } from "../../types";
import { useTranslation } from "../../i18n";
import { resolveCachedAssetUrl } from "../../utils/assets";
import { LoadingBar } from "../../components/ui/LoadingIndicators";
import { ProfileRefreshButton } from "./ProfileRefreshButton";
import { getRankedCrestUrl, getRankedMiniCrestUrl } from "./profileHelpers";

const COPIED_FEEDBACK_RESET_MS = 1800;

interface ProfileHeroCardProps {
  summoner: SummonerInfo | null;
  displaySummoner: SummonerInfo;
  profile: PlayerProfile | null;
  loading: boolean;
  refreshCooldownUntilMs?: number;
  refreshCooldownSecs?: number;
  onRefresh: () => void;
}

export const ProfileHeroCard = memo(function ProfileHeroCard({
  summoner,
  displaySummoner,
  profile,
  loading,
  refreshCooldownUntilMs,
  refreshCooldownSecs,
  onRefresh,
}: ProfileHeroCardProps) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const isMountedRef = useRef(true);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const summonerName = displaySummoner.gameName || displaySummoner.displayName;
  const riotId = summonerName
    ? displaySummoner.tagLine
      ? `${summonerName}#${displaySummoner.tagLine}`
      : summonerName
    : "";
  const skinName = profile?.background_skin_name?.trim() || "";

  const clearCopyTimer = useCallback(() => {
    if (copyTimerRef.current !== null) {
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      clearCopyTimer();
    };
  }, [clearCopyTimer]);

  useEffect(() => {
    clearCopyTimer();
    setCopied(false);
  }, [riotId, clearCopyTimer]);

  const handleCopyRiotId = useCallback(async () => {
    if (!riotId || !navigator.clipboard?.writeText) return;
    try {
      await navigator.clipboard.writeText(riotId);
      if (!isMountedRef.current) return;
      clearCopyTimer();
      setCopied(true);
      copyTimerRef.current = setTimeout(() => {
        if (isMountedRef.current) {
          setCopied(false);
        }
        copyTimerRef.current = null;
      }, COPIED_FEEDBACK_RESET_MS);
    } catch {
      // Clipboard writes may be rejected in restricted WebView environments.
    }
  }, [riotId, clearCopyTimer]);

  return (
    <section className="card profile-hero-card">
      <LoadingBar active={loading} testId="profile-loading-bar" />

      <div className="profile-hero-main">
        <div className="profile-identity">
          <div className="profile-avatar-wrap">
            {profile?.profile_icon_url ? (
              <div className="dd-icon-frame profile-avatar-frame">
                <img
                  src={resolveCachedAssetUrl(profile.profile_icon_url)}
                  alt={t("profile.summonerIconAlt")}
                  className="profile-avatar-img"
                  decoding="async"
                />
              </div>
            ) : (
              <div className="profile-avatar-placeholder">
                {(summonerName || "?").charAt(0).toUpperCase()}
              </div>
            )}
            <span className="profile-level-badge" data-testid="profile-level">
              {t("profile.levelPrefix", { level: displaySummoner.summonerLevel })}
            </span>
          </div>

          <div className="profile-identity-meta">
            <div className="profile-riot-id-row">
              <h2 className="profile-riot-id-heading">
                <button
                  type="button"
                  className="profile-riot-id"
                  data-testid="copy-riot-id-btn"
                  onClick={() => {
                    void handleCopyRiotId();
                  }}
                  disabled={!riotId}
                  title={riotId ? t("profile.copyRiotIdTitle", { riotId }) : undefined}
                  aria-label={riotId ? t("profile.copyRiotIdAria", { riotId }) : undefined}
                >
                  <span className="profile-summoner-name">{summonerName}</span>
                  {displaySummoner.tagLine && (
                    <span className="profile-tagline">#{displaySummoner.tagLine}</span>
                  )}
                </button>
              </h2>
              {copied && (
                <span
                  className="profile-copied-badge"
                  role="status"
                  aria-live="polite"
                  data-testid="profile-riot-id-copied"
                >
                  {t("profile.riotIdCopied")}
                </span>
              )}
            </div>

            {skinName && (
              <span
                className="profile-skin-badge"
                data-testid="profile-skin-badge"
                title={t("profile.backgroundSkinTitle", { skin: skinName })}
              >
                <svg
                  className="profile-skin-badge-icon"
                  viewBox="0 0 24 24"
                  width="11"
                  height="11"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <rect x="3" y="3" width="18" height="18" rx="2" ry="2" />
                  <circle cx="8.5" cy="8.5" r="1.5" />
                  <polyline points="21 15 16 10 5 21" />
                </svg>
                <span className="profile-skin-badge-text">{skinName}</span>
              </span>
            )}
          </div>
        </div>

        <div className="profile-hero-right">
          {profile?.ranked_stats && profile.ranked_stats.length > 0 && (
            <div className="profile-ranked-row" data-testid="profile-ranked-row">
              {profile.ranked_stats.map((rank) => {
                const isUnranked = rank.tier === "UNRANKED";
                const totalRanked = rank.wins + rank.losses;
                const rankedWr =
                  totalRanked > 0 ? Math.round((rank.wins / totalRanked) * 100) : 0;
                const rankDisplay = isUnranked
                  ? t("profile.unranked")
                  : `${rank.tier_label}${rank.division ? ` ${rank.division}` : ""}`;
                const lpLabel = t("profile.lpLabel");
                const winShort = t("profile.winShort");
                const lossShort = t("profile.lossShort");

                return (
                  <div
                    key={rank.queue_type}
                    className={`ranked-pill ${isUnranked ? "unranked" : ""}`}
                    data-testid={`ranked-pill-${rank.queue_type}`}
                    title={
                      isUnranked
                        ? `${rank.queue_label}: ${t("profile.unranked")}`
                        : `${rank.queue_label}: ${rankDisplay} — ${rank.league_points} ${lpLabel} · ${rank.wins}${winShort} ${rank.losses}${lossShort} (${rankedWr}%)`
                    }
                  >
                    <div className="ranked-crest-wrap">
                      <img
                        src={getRankedCrestUrl(rank.tier)}
                        alt={t("profile.rankIconAlt", {
                          queue: rank.queue_label,
                          rank: rankDisplay,
                        })}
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
                      <span className="ranked-queue-label">{rank.queue_label}</span>
                      <span className="ranked-tier-text">{rankDisplay}</span>
                      {!isUnranked && (
                        <span className="ranked-lp-meta">
                          {rank.league_points} {lpLabel} · {rank.wins}
                          {winShort} {rank.losses}
                          {lossShort} ({rankedWr}%)
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <div className="profile-hero-actions">
            <ProfileRefreshButton
              disabled={!summoner}
              loading={loading}
              cooldownUntilMs={refreshCooldownUntilMs}
              cooldownSecsOverride={refreshCooldownSecs}
              onRefresh={onRefresh}
            />
          </div>
        </div>
      </div>
    </section>
  );
});
