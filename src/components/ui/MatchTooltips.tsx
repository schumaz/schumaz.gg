import {
  ArenaAugmentMetadata,
  RuneMetadata,
  SpellMetadata,
} from "../../types";
import { useTranslation } from "../../i18n";
import { getAugmentRarityMeta } from "../../utils/augmentRarity";

export type RuneMetadataMap = Partial<Record<number, RuneMetadata>>;
export type SpellMetadataMap = Partial<Record<number, SpellMetadata>>;
export type AugmentMetadataMap = Partial<Record<number, ArenaAugmentMetadata>>;

export function lookupRuneMetadata(
  runeMetadata: RuneMetadataMap | undefined | null,
  runeId: number
): RuneMetadata | undefined {
  if (!runeMetadata || runeId <= 0) return undefined;
  return runeMetadata[runeId];
}

export function lookupSpellMetadata(
  spellMetadata: SpellMetadataMap | undefined | null,
  spellId: number
): SpellMetadata | undefined {
  if (!spellMetadata || spellId <= 0) return undefined;
  return spellMetadata[spellId];
}

export function lookupAugmentMetadata(
  augmentMetadata: AugmentMetadataMap | undefined | null,
  augmentId: number
): ArenaAugmentMetadata | undefined {
  if (!augmentMetadata || augmentId <= 0) return undefined;
  return augmentMetadata[augmentId];
}

interface AugmentTooltipContentProps {
  augmentId: number;
  metadata?: ArenaAugmentMetadata;
  subtitle?: string;
}

/**
 * Pure visual rich tooltip body for an Arena / ARAM Mayhem augment (name, rarity badge, optional stats, description).
 */
export function AugmentTooltipContent({
  augmentId,
  metadata,
  subtitle,
}: AugmentTooltipContentProps) {
  const { t } = useTranslation();
  const title = metadata?.name?.trim() || t("profile.augmentFallback", { id: augmentId });
  const rarityMeta = getAugmentRarityMeta(metadata?.rarity, t, "arena");
  const desc = metadata?.desc?.trim() ?? "";

  return (
    <>
      <div className="rich-tooltip-header">
        <span className="rich-tooltip-title">{title}</span>
        {rarityMeta && (
          <span className={`rich-tooltip-rarity ${rarityMeta.className}`}>
            {rarityMeta.label}
          </span>
        )}
      </div>
      {subtitle && <span className="rich-tooltip-subtitle">{subtitle}</span>}
      {desc && <p className="rich-tooltip-desc">{desc}</p>}
    </>
  );
}
