import { memo } from "react";
import { useTranslation } from "../../i18n";
import { resolveCachedAssetUrl } from "../../utils/assets";
import { getAugmentRarityClass } from "../../utils/augmentRarity";
import { RuneTooltipContent, SpellTooltipContent } from "../../components/ui/BuildTooltips";
import {
  AugmentMetadataMap,
  AugmentTooltipContent,
  lookupAugmentMetadata,
  lookupRuneMetadata,
  lookupSpellMetadata,
  RuneMetadataMap,
  SpellMetadataMap,
} from "../../components/ui/MatchTooltips";
import { Tooltip } from "../../components/ui/Tooltip";

/** Common spell/rune/augment fields shared by `RecentMatchInfo` and `ScoreboardParticipant`. */
export interface MatchLoadoutData {
  spell1_id: number;
  spell1_icon_url: string;
  spell2_id: number;
  spell2_icon_url: string;
  primary_rune_id?: number;
  primary_rune_icon_url?: string;
  primary_style_id?: number;
  primary_style_icon_url?: string;
  sub_style_id?: number;
  sub_style_icon_url?: string;
  augment_ids?: number[];
}

export const ScoreboardAugmentsStrip = memo(function ScoreboardAugmentsStrip({
  augmentIds,
  augmentMetadata,
  focusableTooltips = true,
  testId,
}: {
  augmentIds: number[];
  augmentMetadata?: AugmentMetadataMap;
  focusableTooltips?: boolean;
  testId?: string;
}) {
  const { t } = useTranslation();
  const validIds = augmentIds.filter((id) => id > 0).slice(0, 6);
  if (validIds.length === 0) return null;

  return (
    <div
      className={`match-augments-grid${validIds.length > 4 ? " is-wide" : ""}`}
      data-testid={testId}
      aria-label={t("profile.augmentsAria")}
    >
      {validIds.map((augId, idx) => {
        const meta = lookupAugmentMetadata(augmentMetadata, augId);
        const alt = meta?.name || t("profile.augmentFallback", { id: augId });
        const iconSrc = meta?.icon_url ? resolveCachedAssetUrl(meta.icon_url) : "";
        return (
          <Tooltip
            key={`${augId}-${idx}`}
            content={() => <AugmentTooltipContent augmentId={augId} metadata={meta} />}
            triggerClassName="ui-tooltip-trigger-fill"
            focusable={focusableTooltips}
          >
            <div className={`match-augment-frame ${getAugmentRarityClass(meta?.rarity)}`}>
              {iconSrc ? (
                <img src={iconSrc} alt={alt} className="match-augment-icon" loading="lazy" decoding="async" />
              ) : (
                <span className="match-augment-fallback">{alt.charAt(0).toUpperCase()}</span>
              )}
            </div>
          </Tooltip>
        );
      })}
    </div>
  );
});

/**
 * Renders summoner spells plus either Arena/Mayhem augments or keystone/secondary rune icons.
 * Used directly inside `.match-champ-col` (with `focusableTooltips={false}`) and inside `.sb-loadout-cell`.
 */
export const MatchLoadoutSlots = memo(function MatchLoadoutSlots({
  loadout,
  runeMetadata,
  spellMetadata,
  augmentMetadata,
  focusableTooltips = true,
  augmentsTestId,
  runesTestId,
}: {
  loadout: MatchLoadoutData;
  runeMetadata?: RuneMetadataMap;
  spellMetadata?: SpellMetadataMap;
  augmentMetadata?: AugmentMetadataMap;
  focusableTooltips?: boolean;
  augmentsTestId?: string;
  runesTestId?: string;
}) {
  const { t } = useTranslation();
  const spells = [
    { id: loadout.spell1_id, url: loadout.spell1_icon_url, alt: t("profile.spell1Alt") },
    { id: loadout.spell2_id, url: loadout.spell2_icon_url, alt: t("profile.spell2Alt") },
  ].filter((s) => Boolean(s.url));

  const augmentIds = (loadout.augment_ids ?? []).filter((id) => id > 0);
  const primaryRuneId = loadout.primary_rune_id ?? 0;
  const primaryStyleId = loadout.primary_style_id ?? 0;
  const subStyleId = loadout.sub_style_id ?? 0;
  const keystoneId = primaryRuneId > 0 ? primaryRuneId : primaryStyleId;
  const keystoneIcon = loadout.primary_rune_icon_url || loadout.primary_style_icon_url || "";
  const runeSlots =
    augmentIds.length === 0
      ? [
          { id: keystoneId, url: keystoneIcon, alt: t("profile.keystoneAlt"), cls: "is-keystone" },
          {
            id: subStyleId,
            url: loadout.sub_style_icon_url || "",
            alt: t("profile.secondaryTreeAlt"),
            cls: "is-secondary",
          },
        ].filter((r) => Boolean(r.url))
      : [];

  return (
    <>
      {spells.length > 0 && (
        <div className="match-spells-col">
          {spells.map((spell, idx) => {
            const meta = lookupSpellMetadata(spellMetadata, spell.id);
            const frame = (
              <div className="dd-icon-frame match-spell-frame">
                <img
                  src={resolveCachedAssetUrl(spell.url)}
                  alt={meta?.name || spell.alt}
                  className="match-spell-icon"
                  loading="lazy"
                  decoding="async"
                />
              </div>
            );
            return meta ? (
              <Tooltip
                key={`${spell.id}-${idx}`}
                content={() => <SpellTooltipContent spell={meta} />}
                focusable={focusableTooltips}
              >
                {frame}
              </Tooltip>
            ) : (
              <div key={`${spell.id}-${idx}`}>{frame}</div>
            );
          })}
        </div>
      )}

      {augmentIds.length > 0 ? (
        <ScoreboardAugmentsStrip
          augmentIds={augmentIds}
          augmentMetadata={augmentMetadata}
          focusableTooltips={focusableTooltips}
          testId={augmentsTestId}
        />
      ) : (
        runeSlots.length > 0 && (
          <div className="match-runes-col" data-testid={runesTestId} aria-label={t("profile.runesAria")}>
            {runeSlots.map((slot, idx) => {
              const meta = lookupRuneMetadata(runeMetadata, slot.id);
              const frame = (
                <div className={`dd-icon-frame match-rune-frame ${slot.cls}`}>
                  <img
                    src={resolveCachedAssetUrl(slot.url)}
                    alt={meta?.name || slot.alt}
                    className="match-rune-icon"
                    loading="lazy"
                    decoding="async"
                  />
                </div>
              );
              return meta ? (
                <Tooltip
                  key={`${slot.cls}-${idx}`}
                  content={() => <RuneTooltipContent rune={meta} />}
                  focusable={focusableTooltips}
                >
                  {frame}
                </Tooltip>
              ) : (
                <div key={`${slot.cls}-${idx}`}>{frame}</div>
              );
            })}
          </div>
        )
      )}
    </>
  );
});

export const ScoreboardLoadoutCell = memo(function ScoreboardLoadoutCell({
  participant,
  runeMetadata,
  spellMetadata,
  augmentMetadata,
}: {
  participant: MatchLoadoutData;
  runeMetadata?: RuneMetadataMap;
  spellMetadata?: SpellMetadataMap;
  augmentMetadata?: AugmentMetadataMap;
}) {
  return (
    <div className="sb-loadout-cell">
      <MatchLoadoutSlots
        loadout={participant}
        runeMetadata={runeMetadata}
        spellMetadata={spellMetadata}
        augmentMetadata={augmentMetadata}
      />
    </div>
  );
});
