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
