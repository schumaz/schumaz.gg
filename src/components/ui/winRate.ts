/**
 * Computes win rate percentage (`0`..`100`) from `win` and `play` counts, returning `null`
 * when the sample size is missing or non-positive.
 */
export function computeWinRate(win?: number | null, play?: number | null): number | null {
  if (
    typeof win !== "number" ||
    typeof play !== "number" ||
    !Number.isFinite(win) ||
    !Number.isFinite(play) ||
    play <= 0 ||
    win < 0
  ) {
    return null;
  }
  return Math.min(100, Math.max(0, (win / play) * 100));
}

/**
 * Returns the semantic tone modifier class (`is-high` / `is-low` / `""`) for a win rate percentage.
 */
export function getWinRateToneClass(winRate: number | null): string {
  if (winRate === null) return "";
  if (winRate >= 52) return "is-high";
  if (winRate < 48) return "is-low";
  return "";
}
