import { memo } from "react";
import { RecentMatchInfo } from "../../types";
import { useTranslation } from "../../i18n";
import { resolveCachedAssetUrl } from "../../utils/assets";
import {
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
  getMultiKillBadge,
  getOpenBuildAriaKey,
  type ProfileChampionTarget,
} from "./profileHelpers";

interface MatchRowSummaryProps {
  match: RecentMatchInfo;
  itemMetadata?: ItemMetadataMap;
  runeMetadata?: RuneMetadataMap;
  spellMetadata?: SpellMetadataMap;
  augmentMetadata?: AugmentMetadataMap;
  onOpenChampionBuild?: (target: ProfileChampionTarget) => void;
}

/**
 * Compact match row body rendered inside `.match-row` alongside `.match-row-btn`.
 * Tooltips pass `focusable={false}` to keep row keyboard navigation clean (expand row, then champion portrait).
 */
export const MatchRowSummary = memo(function MatchRowSummary({
  match,
  itemMetadata,
  runeMetadata,
  spellMetadata,
  augmentMetadata,
  onOpenChampionBuild,
}: MatchRowSummaryProps) {
  const { t, locale, formatRelativeTime } = useTranslation();
  const isRemake = match.remake === true;
  const isArena = match.game_mode_key === "arena";
  const rawPlacement = match.arena_placement;
  const arenaPlacement =
    typeof rawPlacement === "number" && rawPlacement >= 1 && rawPlacement <= 8 ? rawPlacement : null;

  const multiKill = getMultiKillBadge(match);
  const kdaText =
    match.deaths === 0
      ? t("profile.perfectKda")
      : t("profile.kdaRatio", {
          ratio: ((match.kills + match.assists) / match.deaths).toFixed(2),
        });

  const canOpenBuild = Boolean(onOpenChampionBuild && match.champion_id > 0);
  const openAriaLabel = canOpenBuild
    ? t(getOpenBuildAriaKey(match.game_mode_key), { name: match.champion_name })
    : undefined;
  const portrait = match.champion_icon_url ? (
    <div className="dd-icon-frame match-champ-frame">
      <img
        src={resolveCachedAssetUrl(match.champion_icon_url)}
        alt={match.champion_name}
        className="match-champ-icon"
        loading="lazy"
        decoding="async"
      />
    </div>
  ) : (
    <div className="match-champ-placeholder">{match.champion_name.charAt(0)}</div>
  );

  return (
    <>
      <div className="match-champ-col">
        {canOpenBuild ? (
          <button
            type="button"
            className="match-champ-btn"
            data-testid={`match-champ-btn-${match.game_id}`}
            aria-label={openAriaLabel}
            title={openAriaLabel}
            onClick={(event) => {
              event.stopPropagation();
              onOpenChampionBuild?.({
                championId: match.champion_id,
                championName: match.champion_name,
                championIconUrl: match.champion_icon_url,
                ...(match.game_mode_key ? { gameModeKey: match.game_mode_key } : {}),
              });
            }}
          >
            {portrait}
          </button>
        ) : (
          portrait
        )}

        <MatchLoadoutSlots
          loadout={match}
          runeMetadata={runeMetadata}
          spellMetadata={spellMetadata}
          augmentMetadata={augmentMetadata}
          focusableTooltips={false}
          augmentsTestId={`match-augments-${match.game_id}`}
          runesTestId={`match-runes-${match.game_id}`}
        />
      </div>

      <div className="match-main-info">
        <div className="match-top-line">
          {isRemake ? (
            <span className="match-result-tag remake" data-testid={`match-remake-badge-${match.game_id}`}>
              {t("profile.remake")}
            </span>
          ) : (
            <span className={`match-result-tag ${match.win ? "win" : "loss"}`}>
              {match.win ? t("profile.victory") : t("profile.defeat")}
            </span>
          )}
          {!isRemake && arenaPlacement !== null && (
            <span
              className={`match-placement-pill tone-${getArenaPlacementTone(arenaPlacement)}`}
              data-testid={`match-placement-${match.game_id}`}
            >
              {formatArenaPlacement(arenaPlacement, locale)}
            </span>
          )}
          <strong className="match-champ-name">{match.champion_name}</strong>
          <span className="match-mode-pill">{match.game_mode_label}</span>
        </div>
        <div className="match-sub-line">
          <span>{formatDuration(match.game_duration_secs)}</span>
          {match.game_creation_ms > 0 && <span>· {formatRelativeTime(match.game_creation_ms)}</span>}
          {!isRemake && multiKill && <span className="match-multikill-pill">{multiKill}</span>}
        </div>
      </div>

      <div className="match-kda-col">
        <span className="match-kda-score">
          {match.kills} / <span className="deaths">{match.deaths}</span> / {match.assists}
        </span>
        <span className="match-kda-ratio">{isArena ? kdaText : `${kdaText} · ${match.cs} CS`}</span>
      </div>

      <MatchItemsGrid
        itemIds={match.item_ids}
        itemIconUrls={match.item_icon_urls}
        trinketId={match.trinket_id ?? 0}
        trinketIconUrl={match.trinket_icon_url ?? ""}
        itemMetadata={itemMetadata}
      />
    </>
  );
});
