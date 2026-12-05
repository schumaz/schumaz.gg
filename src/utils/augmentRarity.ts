import { TranslationKey, TranslationParams, translate } from "../i18n";

export type AugmentRarity = 1 | 4 | 8;
export type AugmentRarityFilter = "all" | AugmentRarity;
export type AugmentRarityMode = "arena" | "aram";

export interface AugmentRarityInfo {
  className: string;
  label: string;
}

export interface AugmentRarityFilterOption {
  id: AugmentRarityFilter;
  label: string;
  dot: string;
}

type TranslatorFn = (key: TranslationKey, params?: TranslationParams) => string;

const defaultTranslate: TranslatorFn = (key, params) => translate("pt_BR", key, params);

const AUGMENT_RARITY_META: Record<
  AugmentRarity,
  { className: string; dotClassName: string; arenaKey: TranslationKey; aramKey: TranslationKey }
> = {
  1: {
    className: "rarity-silver",
    dotClassName: "dot-silver",
    arenaKey: "arena.raritySilver",
    aramKey: "aram.raritySilver",
  },
  4: {
    className: "rarity-gold",
    dotClassName: "dot-gold",
    arenaKey: "arena.rarityGold",
    aramKey: "aram.rarityGold",
  },
  8: {
    className: "rarity-prismatic",
    dotClassName: "dot-prismatic",
    arenaKey: "arena.rarityPrismatic",
    aramKey: "aram.rarityPrismatic",
  },
};

const AUGMENT_RARITY_ORDER: readonly AugmentRarity[] = [1, 4, 8];

function isKnownAugmentRarity(rarity: number | null | undefined): rarity is AugmentRarity {
  return rarity === 1 || rarity === 4 || rarity === 8;
}

/**
 * Maps canonical augment rarity (`1` = Silver, `4` = Gold, `8` = Prismatic) to its CSS class name.
 */
export function getAugmentRarityClass(
  rarity: number | null | undefined,
  fallbackClassName = ""
): string {
  return isKnownAugmentRarity(rarity) ? AUGMENT_RARITY_META[rarity].className : fallbackClassName;
}

/**
 * Resolves the CSS class and localized label for canonical augment rarity (`1`/`4`/`8`),
 * returning `null` for unknown or missing rarity values.
 */
export function getAugmentRarityMeta(
  rarity: number | null | undefined,
  t: TranslatorFn = defaultTranslate,
  mode: AugmentRarityMode = "arena"
): AugmentRarityInfo | null {
  if (!isKnownAugmentRarity(rarity)) return null;
  const entry = AUGMENT_RARITY_META[rarity];
  return {
    className: entry.className,
    label: t(mode === "aram" ? entry.aramKey : entry.arenaKey),
  };
}

/**
 * Builds the segmented filter options (`All` + `1`/`4`/`8` rarities) for Arena or ARAM Mayhem.
 */
export function getAugmentRarityFilterOptions(
  t: TranslatorFn = defaultTranslate,
  mode: AugmentRarityMode = "arena"
): AugmentRarityFilterOption[] {
  return [
    { id: "all", label: t(mode === "aram" ? "aram.rarityAll" : "arena.rarityAll"), dot: "" },
    ...AUGMENT_RARITY_ORDER.map((id) => {
      const entry = AUGMENT_RARITY_META[id];
      return {
        id,
        label: t(mode === "aram" ? entry.aramKey : entry.arenaKey),
        dot: entry.dotClassName,
      };
    }),
  ];
}
