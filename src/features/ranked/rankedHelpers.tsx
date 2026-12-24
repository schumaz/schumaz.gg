import { TranslationKey, TranslationParams, translate } from "../../i18n";
import { RankedChampionEntry, RankedLane } from "../../types";
import { normalizeChampionSearch } from "../../utils/championSearch";
import {
  compareMetricDesc,
  normalizeChampionTier,
  RankedSortBy,
} from "../../components/ui/championTier";
import type { RankedLaneFilter } from "./rankedStorage";

export type { RankedSortBy };

type TranslatorFn = (key: TranslationKey, params?: TranslationParams) => string;
const defaultTranslate: TranslatorFn = (key, params) => translate("pt_BR", key, params);

const CDRAGON_POSITION_SVG_BASE =
  "https://raw.communitydragon.org/latest/plugins/rcp-fe-lol-static-assets/global/default/svg";

export const LANE_ORDER: RankedLane[] = ["top", "jungle", "mid", "adc", "support"];

export interface LaneMetaItem {
  label: string;
  shortLabel: string;
  iconUrl: string;
}

export function getLaneMeta(
  t: TranslatorFn = defaultTranslate
): Record<RankedLane, LaneMetaItem> {
  return {
    top: {
      label: t("filters.lanes.top"),
      shortLabel: t("filters.lanes.topShort"),
      iconUrl: `${CDRAGON_POSITION_SVG_BASE}/position-top-light.svg`,
    },
    jungle: {
      label: t("filters.lanes.jungle"),
      shortLabel: t("filters.lanes.jungleShort"),
      iconUrl: `${CDRAGON_POSITION_SVG_BASE}/position-jungle-light.svg`,
    },
    mid: {
      label: t("filters.lanes.mid"),
      shortLabel: t("filters.lanes.midShort"),
      iconUrl: `${CDRAGON_POSITION_SVG_BASE}/position-middle-light.svg`,
    },
    adc: {
      label: t("filters.lanes.adc"),
      shortLabel: t("filters.lanes.adcShort"),
      iconUrl: `${CDRAGON_POSITION_SVG_BASE}/position-bottom-light.svg`,
    },
    support: {
      label: t("filters.lanes.support"),
      shortLabel: t("filters.lanes.supportShort"),
      iconUrl: `${CDRAGON_POSITION_SVG_BASE}/position-utility-light.svg`,
    },
  };
}

export const LANE_META = getLaneMeta();

function compareAllLanesEntries(a: RankedChampionEntry, b: RankedChampionEntry): number {
  const aOverall = a.overall_rank ?? 0;
  const bOverall = b.overall_rank ?? 0;
  const aHasOverall = aOverall > 0;
  const bHasOverall = bOverall > 0;
  if (aHasOverall && bHasOverall && aOverall !== bOverall) return aOverall - bOverall;
  if (aHasOverall !== bHasOverall) return aHasOverall ? -1 : 1;

  const aWr = a.win_rate ?? -1;
  const bWr = b.win_rate ?? -1;
  if (aWr !== bWr) return bWr - aWr;

  const aPr = a.pick_rate ?? -1;
  const bPr = b.pick_rate ?? -1;
  if (aPr !== bPr) return bPr - aPr;

  const aValid = a.rank > 0 ? 0 : 1;
  const bValid = b.rank > 0 ? 0 : 1;
  if (aValid !== bValid) return aValid - bValid;
  if (a.rank !== b.rank) return a.rank - b.rank;

  return a.name.localeCompare(b.name);
}

function compareSingleLaneEntries(a: RankedChampionEntry, b: RankedChampionEntry): number {
  const aValid = a.rank > 0 ? 0 : 1;
  const bValid = b.rank > 0 ? 0 : 1;
  if (aValid !== bValid) return aValid - bValid;
  if (a.rank !== b.rank) return a.rank - b.rank;
  return compareAllLanesEntries(a, b);
}

export interface TierGroup {
  tier: number;
  items: RankedChampionEntry[];
}

export function filterRankedChampions(
  entries: RankedChampionEntry[],
  lane: RankedLaneFilter,
  tierFilter: string,
  search: string,
  favoriteChampionIds?: ReadonlySet<number> | null
): RankedChampionEntry[] {
  const query = normalizeChampionSearch(search);
  return entries.filter((c) => {
    if (favoriteChampionIds && !favoriteChampionIds.has(c.id)) return false;
    if (lane !== "all" && c.lane !== lane) return false;
    if (tierFilter !== "all" && String(normalizeChampionTier(c.tier)) !== tierFilter) return false;
    if (query && !normalizeChampionSearch(c.name).includes(query)) return false;
    return true;
  });
}

export function sortRankedChampions(
  entries: RankedChampionEntry[],
  sortBy: RankedSortBy,
  mode: "all" | "lane"
): RankedChampionEntry[] {
  const fallbackCompare = mode === "all" ? compareAllLanesEntries : compareSingleLaneEntries;
  if (sortBy === "default") {
    return [...entries].sort(fallbackCompare);
  }
  return [...entries].sort((a, b) => {
    const diff = compareMetricDesc(a[sortBy], b[sortBy]);
    if (diff !== 0) return diff;
    return fallbackCompare(a, b);
  });
}

export function groupByTier(
  entries: RankedChampionEntry[],
  mode: "all" | "lane"
): TierGroup[] {
  const tierMap = new Map<number, RankedChampionEntry[]>();
  for (const item of entries) {
    const normalizedTier = normalizeChampionTier(item.tier);
    const list = tierMap.get(normalizedTier);
    if (list) {
      list.push(item);
    } else {
      tierMap.set(normalizedTier, [item]);
    }
  }

  return Array.from(tierMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([tier, items]) => ({
      tier,
      items: [...items].sort(mode === "all" ? compareAllLanesEntries : compareSingleLaneEntries),
    }));
}
