import { TranslationKey, TranslationParams, translate } from "../../i18n";
import {
  AramAugmentEntry,
  AramChampionRank,
  AramMode,
  ChampionBuild,
  FlashKeyPreference,
  SpellMetadata,
} from "../../types";
import {
  AugmentRarityFilter,
  getAugmentRarityMeta,
} from "../../utils/augmentRarity";

import {
  AramSortBy,
  compareMetricDesc,
  normalizeChampionTier,
} from "../../components/ui/championTier";
import { normalizeChampionSearch } from "../../utils/championSearch";

export { getChampionTierClass, getChampionTierLabel } from "../../components/ui/championTier";

export type { AramSortBy, AugmentRarityFilter };

export type AramMayhemPanel = "augments" | "build";

export interface AramClassicBuildFilters {
  tier: string | null;
  region: string;
  patch: string | null;
}

export const DEFAULT_ARAM_CLASSIC_FILTERS: AramClassicBuildFilters = {
  tier: null,
  region: "global",
  patch: null,
};

export interface AramModeModel {
  savedMode: AramMode | null;
  showChooser: boolean;
  onSelectMode: (mode: AramMode) => void;
}

export interface AramTierListModel {
  lists: Partial<Record<AramMode, AramChampionRank[]>>;
  loading: Partial<Record<AramMode, boolean>>;
  errors: Partial<Record<AramMode, string | null>>;
  onRetry: (mode: AramMode) => void;
}

export interface AramClassicModel {
  selectedChampion?: AramChampionRank | null;
  build?: ChampionBuild | null;
  buildLoading?: boolean;
  buildError?: string | null;
  orderedSpells?: SpellMetadata[];
  spellPairIndex?: number;
  runePageIndex?: number;
  buildIndex?: number;
  onSelectChampion?: (champion: AramChampionRank) => void;
  onBackToList?: () => void;
  onDetailFilterChange?: (
    filterType: "position" | "tier" | "region" | "patch",
    value: string
  ) => void;
  onRetryBuild?: () => void;
  onSelectSpellPair?: (pairIndex: number) => void;
  onSelectRunePage?: (pageIndex: number) => void;
  onSelectBuild?: (index: number) => void;
}

export interface AramMayhemModel {
  selectedChampionKey: string | null;
  onSelectChampion: (championKey: string) => void;
  augmentsByChampion: Record<string, AramAugmentEntry[]>;
  augmentsLoading: boolean;
  augmentsError: string | null;
  onRetryAugments: () => void;
  panel?: AramMayhemPanel;
  onSelectPanel?: (panel: AramMayhemPanel) => void;
  buildsByChampion?: Record<string, ChampionBuild>;
  buildLoading?: boolean;
  buildError?: string | null;
  orderedSpells?: SpellMetadata[];
  spellPairIndex?: number;
  buildIndex?: number;
  onSelectSpellPair?: (pairIndex: number) => void;
  onSelectBuild?: (index: number) => void;
  onRetryBuild?: () => void;
}

export interface AramTabProps {
  isActive: boolean;
  flashKey?: FlashKeyPreference;
  mode: AramModeModel;
  tierList: AramTierListModel;
  classic?: AramClassicModel;
  mayhem?: AramMayhemModel;
  favoriteChampionIds?: ReadonlySet<number>;
  onToggleFavoriteChampion?: (championId: number) => void;
}

type TranslatorFn = (key: TranslationKey, params?: TranslationParams) => string;
const defaultTranslate: TranslatorFn = (key, params) => translate("pt_BR", key, params);

export const LEAGUE_ARAM_ICON_URL =
  "https://raw.communitydragon.org/latest/plugins/rcp-be-lol-game-data/global/default/content/src/leagueclient/gamemodeassets/aram/img/game-select-icon-active.png";

export const LEAGUE_ARAM_MAYHEM_ICON_URL =
  "https://raw.communitydragon.org/latest/plugins/rcp-be-lol-game-data/global/default/assets/ux/kiwi/augments/icons/poroking_large.png";

export function getAugmentTierLabel(tier: number): string {
  switch (tier) {
    case 0:
      return "S";
    case 1:
      return "A";
    case 2:
      return "B";
    case 3:
      return "C";
    case 4:
      return "D";
    default:
      return "E";
  }
}

export function getAugmentTierClass(tier: number): string {
  switch (tier) {
    case 0:
      return "aug-tier-s";
    case 1:
      return "aug-tier-a";
    case 2:
      return "aug-tier-b";
    case 3:
      return "aug-tier-c";
    default:
      return "aug-tier-low";
  }
}

export function getAugmentRarityInfo(
  rarity: number | null | undefined,
  t: TranslatorFn = defaultTranslate
): {
  label: string;
  className: string;
} {
  return (
    getAugmentRarityMeta(rarity, t, "aram") ?? {
      label: t("aram.raritySpecial"),
      className: "rarity-neutral",
    }
  );
}

export function filterAramChampions(
  entries: AramChampionRank[],
  tierFilter: string,
  search: string,
  favoriteChampionIds?: ReadonlySet<number> | null
): AramChampionRank[] {
  const query = normalizeChampionSearch(search);
  return entries.filter((c) => {
    if (favoriteChampionIds && !favoriteChampionIds.has(c.id)) return false;
    if (tierFilter !== "all" && String(normalizeChampionTier(c.tier)) !== tierFilter) return false;
    if (query && !normalizeChampionSearch(c.name).includes(query)) return false;
    return true;
  });
}

export function sortAramChampions(
  entries: AramChampionRank[],
  sortBy: AramSortBy
): AramChampionRank[] {
  if (sortBy === "default") return entries;
  return [...entries].sort((a, b) => {
    const diff = compareMetricDesc(a[sortBy], b[sortBy]);
    if (diff !== 0) return diff;
    const aValid = a.rank > 0 ? 0 : 1;
    const bValid = b.rank > 0 ? 0 : 1;
    if (aValid !== bValid) return aValid - bValid;
    if (a.rank !== b.rank) return a.rank - b.rank;
    return a.name.localeCompare(b.name);
  });
}

export function sortAugmentsBestToWorst(augments: AramAugmentEntry[]): AramAugmentEntry[] {
  return [...augments].sort((a, b) => {
    if (a.tier !== b.tier) return a.tier - b.tier;
    const popDiff = (b.popular ?? 0) - (a.popular ?? 0);
    if (Math.abs(popDiff) > 0.0001) return popDiff;
    const perfDiff = (b.performance ?? 0) - (a.performance ?? 0);
    if (Math.abs(perfDiff) > 0.0001) return perfDiff;
    return a.name.localeCompare(b.name);
  });
}
