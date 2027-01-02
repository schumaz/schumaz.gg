import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { RecentMatchInfo } from "../../types";
import { useTranslation } from "../../i18n";
import { resolveCachedAssetUrl } from "../../utils/assets";
import type {
  AugmentMetadataMap,
  ItemMetadataMap,
  RuneMetadataMap,
  SpellMetadataMap,
} from "../../components/ui";
import { MatchItemsGrid } from "./MatchItemsGrid";
import { MatchLoadoutSlots } from "./ScoreboardLoadoutCell";
import {
  formatArenaPlacement,
  formatDuration,
  getArenaPlacementTone,
} from "./profileHelpers";

export const MAX_OVERVIEW_LATEST_MATCHES = 5;
const MIN_ROW_HEIGHT_PX = 56;
const DEFAULT_ROW_GAP_PX = 6;

function isAutoHeightScrollableMode(listEl: HTMLElement): boolean {
  if (typeof window === "undefined" || typeof window.getComputedStyle !== "function") return false;
  const listOverflow = window.getComputedStyle(listEl).overflowY;
  if (listOverflow === "visible" || listOverflow === "auto" || listOverflow === "scroll") return true;
  const bento = listEl.closest(".profile-overview-bento");
  if (bento && /^(auto|scroll)$/.test(window.getComputedStyle(bento).overflowY)) return true;
  const layout = listEl.closest(".profile-layout");
  return Boolean(layout && /^(auto|scroll)$/.test(window.getComputedStyle(layout).overflowY));
}

interface ProfileOverviewLatestMatchesCardProps {
  recentMatches: RecentMatchInfo[];
  itemMetadata?: ItemMetadataMap;
  runeMetadata?: RuneMetadataMap;
  spellMetadata?: SpellMetadataMap;
  augmentMetadata?: AugmentMetadataMap;
  onGoToMatches?: () => void;
  onSelectMatch?: (gameId: number) => void;
}

export const ProfileOverviewLatestMatchesCard = memo(function ProfileOverviewLatestMatchesCard({
  recentMatches,
  itemMetadata,
  runeMetadata,
  spellMetadata,
  augmentMetadata,
  onGoToMatches,
  onSelectMatch,
}: ProfileOverviewLatestMatchesCardProps) {
  const { t, locale, formatRelativeTime } = useTranslation();
  const listRef = useRef<HTMLDivElement | null>(null);
  const [maxVisible, setMaxVisible] = useState(MAX_OVERVIEW_LATEST_MATCHES);
  const hasMatches = recentMatches.length > 0;

  const measureCapacity = useCallback((observedHeight?: number) => {
    const listEl = listRef.current;
    if (!listEl) return;

    if (isAutoHeightScrollableMode(listEl)) {
      setMaxVisible((prev) =>
        prev === MAX_OVERVIEW_LATEST_MATCHES ? prev : MAX_OVERVIEW_LATEST_MATCHES
      );
      return;
    }

    const availableHeight =
      typeof observedHeight === "number" ? observedHeight : listEl.clientHeight;
    if (availableHeight <= 0) return;

    const fitCount = Math.floor(
      (availableHeight + DEFAULT_ROW_GAP_PX) / (MIN_ROW_HEIGHT_PX + DEFAULT_ROW_GAP_PX)
    );
    const nextMax = Math.max(1, Math.min(MAX_OVERVIEW_LATEST_MATCHES, fitCount));
    setMaxVisible((prev) => (prev === nextMax ? prev : nextMax));
  }, []);

  useLayoutEffect(() => {
    measureCapacity();
    const listEl = listRef.current;
    if (!listEl || typeof ResizeObserver === "undefined") return;

    const observer = new ResizeObserver((entries) => {
      const listEntry = entries.find((entry) => entry.target === listEl);
      measureCapacity(listEntry?.contentRect.height);
    });
    observer.observe(listEl);
    const bentoEl = listEl.closest(".profile-overview-bento");
    if (bentoEl && bentoEl !== listEl) {
      observer.observe(bentoEl);
    }
    return () => observer.disconnect();
  }, [measureCapacity, hasMatches]);

  const latestMatches = useMemo(
    () => recentMatches.slice(0, maxVisible),
    [recentMatches, maxVisible]
  );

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
        <div className="overview-latest-list" ref={listRef} data-testid="overview-latest-list">
          {latestMatches.map((m) => {
            const isRemake = m.remake === true;
            const isArena = m.game_mode_key === "arena";
            const rawPlacement = m.arena_placement;
            const arenaPlacement =
              typeof rawPlacement === "number" && rawPlacement >= 1 && rawPlacement <= 8
                ? rawPlacement
                : null;
            const tag = isRemake
              ? t("profile.remake")
              : isArena && arenaPlacement !== null
                ? formatArenaPlacement(arenaPlacement, locale)
                : m.win
                  ? t("profile.winShort")
                  : t("profile.lossShort");
            const tone = isRemake ? "remake" : m.win ? "win" : "loss";
            const kdaRatioText =
              m.deaths === 0
                ? t("profile.perfectKda")
                : t("profile.kdaRatio", {
                    ratio: ((m.kills + m.assists) / m.deaths).toFixed(2),
                  });

            return (
              <div
                key={m.game_id}
                className={`overview-latest-row ${tone}${onSelectMatch ? " is-clickable" : ""}`}
              >
                <button
                  type="button"
                  className="overview-latest-row-btn"
                  data-testid={`overview-latest-match-${m.game_id}`}
                  aria-label={`${m.champion_name} — ${tag} (${m.kills}/${m.deaths}/${m.assists})`}
                  disabled={!onSelectMatch}
                  onClick={() => onSelectMatch?.(m.game_id)}
                />

                <div className="overview-latest-champ-col">
                  {m.champion_icon_url ? (
                    <div className="dd-icon-frame overview-latest-frame">
                      <img
                        src={resolveCachedAssetUrl(m.champion_icon_url)}
                        alt={m.champion_name}
                        className="overview-latest-icon"
                        loading="lazy"
                        decoding="async"
                      />
                    </div>
                  ) : (
                    <div className="overview-latest-placeholder">{m.champion_name.charAt(0)}</div>
                  )}

                  <MatchLoadoutSlots
                    loadout={m}
                    runeMetadata={runeMetadata}
                    spellMetadata={spellMetadata}
                    augmentMetadata={augmentMetadata}
                    focusableTooltips={false}
                  />
                </div>

                <div className="overview-latest-meta">
                  <div className="overview-latest-top-line">
                    <span
                      className={`overview-latest-tag ${tone}${
                        !isRemake && isArena && arenaPlacement !== null
                          ? ` tone-${getArenaPlacementTone(arenaPlacement)}`
                          : ""
                      }`}
                    >
                      {tag}
                    </span>
                    <span className="overview-latest-champ">{m.champion_name}</span>
                  </div>
                  <div className="overview-latest-sub-line">
                    <span className="overview-latest-mode">{m.game_mode_label}</span>
                    {m.game_duration_secs > 0 && (
                      <span>· {formatDuration(m.game_duration_secs)}</span>
                    )}
                    {m.game_creation_ms > 0 && (
                      <span className="overview-latest-rel">
                        · {formatRelativeTime(m.game_creation_ms)}
                      </span>
                    )}
                  </div>
                </div>

                <div className="overview-latest-kda-col">
                  <span className="overview-latest-kda">
                    {m.kills}/<span className="deaths">{m.deaths}</span>/{m.assists}
                  </span>
                  <span className="overview-latest-kda-sub">
                    {isArena ? kdaRatioText : `${kdaRatioText} · ${m.cs} CS`}
                  </span>
                </div>

                <MatchItemsGrid
                  itemIds={m.item_ids}
                  itemIconUrls={m.item_icon_urls}
                  trinketId={m.trinket_id ?? 0}
                  trinketIconUrl={m.trinket_icon_url ?? ""}
                  itemMetadata={itemMetadata}
                  layout="grid"
                />
              </div>
            );
          })}
        </div>
      ) : (
        <p className="text-muted">{t("profile.noMatchesFilter")}</p>
      )}
    </section>
  );
});
