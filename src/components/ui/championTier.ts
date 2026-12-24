/**
 * Canonical 0-based champion meta tier helpers (`0 = OP`, `1 = Tier 1`, ..., `4 = Tier 4`).
 */
export function normalizeChampionTier(tier: number): number {
  return Math.max(0, Math.min(4, Math.floor(tier)));
}

export function getChampionTierLabel(tier: number): string {
  const clamped = normalizeChampionTier(tier);
  if (clamped === 0) return "OP";
  return `Tier ${clamped}`;
}

export function getChampionTierClass(tier: number): string {
  const clamped = normalizeChampionTier(tier);
  if (clamped === 0) return "tier-op";
  if (clamped === 1) return "tier-1";
  if (clamped === 2) return "tier-2";
  if (clamped === 3) return "tier-3";
  return "tier-4";
}

export type RankedSortBy = "default" | "win_rate" | "pick_rate" | "ban_rate";
export type ArenaSortBy = "default" | "win_rate" | "first_place_rate" | "pick_rate" | "ban_rate";
export type AramSortBy = "default" | "win_rate" | "pick_rate";
export type TierListSortBy = RankedSortBy | ArenaSortBy | AramSortBy;

/**
 * Compares two optional numeric metrics in descending order, placing missing values last.
 */
export function compareMetricDesc(
  aVal: number | null | undefined,
  bVal: number | null | undefined
): number {
  const aHas = typeof aVal === "number" && Number.isFinite(aVal);
  const bHas = typeof bVal === "number" && Number.isFinite(bVal);
  if (aHas && bHas && aVal !== bVal) return bVal - aVal;
  if (aHas !== bHas) return aHas ? -1 : 1;
  return 0;
}
