import { describe, expect, it } from "vitest";
import {
  getChampionTierClass,
  getChampionTierLabel,
  normalizeChampionTier,
} from "../components/ui/championTier";

describe("normalizeChampionTier", () => {
  it("clamps tiers below 0 and at or above 5 into the canonical 0..4 range", () => {
    expect(normalizeChampionTier(-3)).toBe(0);
    expect(normalizeChampionTier(-0.1)).toBe(0);
    expect(normalizeChampionTier(0)).toBe(0);
    expect(normalizeChampionTier(2.9)).toBe(2);
    expect(normalizeChampionTier(4)).toBe(4);
    expect(normalizeChampionTier(5)).toBe(4);
    expect(normalizeChampionTier(99)).toBe(4);
  });

  it("maps out-of-range tiers to OP and Tier 4 labels and classes", () => {
    expect(getChampionTierLabel(-1)).toBe("OP");
    expect(getChampionTierClass(-1)).toBe("tier-op");
    expect(getChampionTierLabel(5)).toBe("Tier 4");
    expect(getChampionTierClass(5)).toBe("tier-4");
  });
});
