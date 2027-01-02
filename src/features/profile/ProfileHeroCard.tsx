import { memo, type KeyboardEvent, type ReactNode } from "react";
import { PlayerProfile, SummonerInfo } from "../../types";
import { useTranslation } from "../../i18n";
import { resolveCachedAssetUrl } from "../../utils/assets";
import { LoadingBar } from "../../components/ui/LoadingIndicators";
import { ProfileRefreshButton } from "./ProfileRefreshButton";
import { ProfileRankedPill } from "./ProfileRankedPill";
import { useCopyRiotId } from "./useCopyRiotId";

export type ProfileSubTab = "overview" | "matches" | "masteries";

const SUBTAB_ORDER: readonly ProfileSubTab[] = ["overview", "matches", "masteries"];

const SUBTAB_ICONS: Record<ProfileSubTab, ReactNode> = {
  overview: (
    <svg className="profile-subtab-icon" viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="2" y="2" width="5" height="5" rx="1.2" />
      <rect x="9" y="2" width="5" height="5" rx="1.2" />
      <rect x="2" y="9" width="5" height="5" rx="1.2" />
      <rect x="9" y="9" width="5" height="5" rx="1.2" />
    </svg>
  ),
  matches: (
    <svg className="profile-subtab-icon" viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="8" cy="8" r="6" />
      <path d="M8 4.8V8l2.2 1.4" />
    </svg>
  ),
  masteries: (
    <svg className="profile-subtab-icon" viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M8 2.2l1.8 3.6 4 .6-2.9 2.8.7 4-3.6-1.9-3.6 1.9.7-4-2.9-2.8 4-.6L8 2.2z" />
    </svg>
  ),
};

interface ProfileHeroCardProps {
  summoner: SummonerInfo | null;
  displaySummoner: SummonerInfo;
  profile: PlayerProfile | null;
  loading: boolean;
  refreshCooldownUntilMs?: number;
  refreshCooldownSecs?: number;
  onRefresh: () => void;
  activeSubTab?: ProfileSubTab;
  onSelectSubTab?: (tab: ProfileSubTab) => void;
  onPrefetchSubTab?: (tab: ProfileSubTab) => void;
  matchesCount?: number;
  masteriesCount?: number;
}

export const ProfileHeroCard = memo(function ProfileHeroCard({
  summoner,
  displaySummoner,
  profile,
  loading,
  refreshCooldownUntilMs,
  refreshCooldownSecs,
  onRefresh,
  activeSubTab = "overview",
  onSelectSubTab,
  onPrefetchSubTab,
  matchesCount = 0,
  masteriesCount = 0,
}: ProfileHeroCardProps) {
  const { t } = useTranslation();

  const summonerName = displaySummoner.gameName || displaySummoner.displayName;
  const riotId = summonerName
    ? displaySummoner.tagLine
      ? `${summonerName}#${displaySummoner.tagLine}`
      : summonerName
    : "";

  const { copied, handleCopyRiotId } = useCopyRiotId(riotId);
  const xpPercent = Math.max(0, Math.min(100, Math.round(displaySummoner.percentCompleteForNextLevel ?? 0)));
  const skinCredit = profile?.background_skin_name?.trim() ?? "";

  const handleSubTabKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!onSelectSubTab || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    const idx = SUBTAB_ORDER.indexOf(activeSubTab);
    const nextIdx =
      e.key === "Home"
        ? 0
        : e.key === "End"
          ? SUBTAB_ORDER.length - 1
          : e.key === "ArrowRight"
            ? (idx + 1) % SUBTAB_ORDER.length
            : (idx - 1 + SUBTAB_ORDER.length) % SUBTAB_ORDER.length;
    const nextTab = SUBTAB_ORDER[nextIdx];
    onSelectSubTab(nextTab);
    e.currentTarget.querySelector<HTMLButtonElement>(`[data-testid="profile-subtab-${nextTab}"]`)?.focus();
  };

  return (
    <section className="card profile-hero-card">
      <LoadingBar active={loading} testId="profile-loading-bar" />

      <div className="profile-hero-main">
        <div className="profile-identity">
          <div
            className="profile-avatar-wrap"
            title={xpPercent > 0 ? t("profile.xpProgressTitle", { percent: xpPercent }) : undefined}
          >
            {xpPercent > 0 && (
              <svg className="profile-xp-ring" viewBox="0 0 100 100" aria-hidden="true" data-testid="profile-xp-ring">
                <rect className="profile-xp-ring-track" x="2.5" y="2.5" width="95" height="95" rx="22" pathLength="100" />
                <rect className="profile-xp-ring-fill" x="2.5" y="2.5" width="95" height="95" rx="22" pathLength="100" strokeDasharray={`${xpPercent} 100`} />
              </svg>
            )}
            {profile?.profile_icon_url ? (
              <div className="dd-icon-frame profile-avatar-frame">
                <img src={resolveCachedAssetUrl(profile.profile_icon_url)} alt={t("profile.summonerIconAlt")} className="profile-avatar-img" decoding="async" fetchPriority="high" />
              </div>
            ) : (
              <div className="profile-avatar-placeholder">{(summonerName || "?").charAt(0).toUpperCase()}</div>
            )}
            <span className="profile-level-badge" data-testid="profile-level">
              {t("profile.levelPrefix", { level: displaySummoner.summonerLevel })}
            </span>
          </div>

          {/* LOCKED INVARIANT (AGENTS.md): Keep summoner name large and vertically centered with zero title/challenge pills below it. */}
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
                <span className="profile-copied-badge" role="status" aria-live="polite" data-testid="profile-riot-id-copied">
                  {t("profile.riotIdCopied")}
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="profile-hero-right">
          {profile?.ranked_stats && profile.ranked_stats.length > 0 && (
            <div className="profile-ranked-row" data-testid="profile-ranked-row">
              {profile.ranked_stats.map((rank) => (
                <ProfileRankedPill key={rank.queue_type} rank={rank} />
              ))}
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

      {(onSelectSubTab || skinCredit) && (
        <div className="profile-hero-nav-row">
          {onSelectSubTab && (
            <div
              className="profile-subtab-dock"
              role="tablist"
              aria-label={t("profile.subtabsAria")}
              onKeyDown={handleSubTabKeyDown}
            >
              {SUBTAB_ORDER.map((tab) => {
                const isSelected = activeSubTab === tab;
                const label =
                  tab === "overview"
                    ? t("profile.subtabOverview")
                    : tab === "matches"
                      ? t("profile.subtabMatches")
                      : t("profile.subtabMasteries");
                const count = tab === "matches" ? matchesCount : tab === "masteries" ? masteriesCount : 0;
                return (
                  <button
                    key={tab}
                    id={`profile-subtab-${tab}`}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    aria-controls={`profile-subpanel-${tab}`}
                    tabIndex={isSelected ? 0 : -1}
                    className={`profile-subtab-btn${isSelected ? " active" : ""}`}
                    data-testid={`profile-subtab-${tab}`}
                    onPointerEnter={onPrefetchSubTab && tab !== "overview" ? () => onPrefetchSubTab(tab) : undefined}
                    onFocus={onPrefetchSubTab && tab !== "overview" ? () => onPrefetchSubTab(tab) : undefined}
                    onClick={() => onSelectSubTab(tab)}
                  >
                    {SUBTAB_ICONS[tab]}
                    <span>{label}</span>
                    {count > 0 && <span className="profile-subtab-count">{count}</span>}
                  </button>
                );
              })}
            </div>
          )}

          {skinCredit && (
            <span
              className="profile-skin-credit"
              data-testid="profile-skin-credit"
              title={t("profile.skinCreditTitle", { name: skinCredit })}
            >
              <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                <rect x="2" y="3" width="12" height="10" rx="2" />
                <circle cx="5.5" cy="6.5" r="1" fill="currentColor" stroke="none" />
                <path d="M2.5 11.5L6.5 8L9.5 10.5L11.5 8.8L13.5 11" />
              </svg>
              <span className="profile-skin-credit-text">{skinCredit}</span>
            </span>
          )}
        </div>
      )}
    </section>
  );
});
