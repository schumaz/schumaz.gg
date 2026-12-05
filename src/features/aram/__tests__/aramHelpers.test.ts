import { describe, it, expect } from "vitest";
import {
  getAugmentRarityInfo,
  getChampionTierClass,
  getChampionTierLabel,
} from "../aramHelpers";

describe("aramHelpers", () => {
  it("maps champion tiers 0..4 to OP and Tier 1..4 labels and CSS classes", () => {
    expect(getChampionTierLabel(0)).toBe("OP");
    expect(getChampionTierClass(0)).toBe("tier-op");
    expect(getChampionTierLabel(1)).toBe("Tier 1");
    expect(getChampionTierClass(1)).toBe("tier-1");
    expect(getChampionTierLabel(2)).toBe("Tier 2");
    expect(getChampionTierClass(2)).toBe("tier-2");
    expect(getChampionTierLabel(3)).toBe("Tier 3");
    expect(getChampionTierClass(3)).toBe("tier-3");
    expect(getChampionTierLabel(4)).toBe("Tier 4");
    expect(getChampionTierClass(4)).toBe("tier-4");
    expect(getChampionTierLabel(5)).toBe("Tier 4");
    expect(getChampionTierClass(5)).toBe("tier-4");
  });

  it("maps ARAM Mayhem augment rarities 1/4/8 and falls back to Especial", () => {
    expect(getAugmentRarityInfo(1)).toEqual({ label: "Prata", className: "rarity-silver" });
    expect(getAugmentRarityInfo(4)).toEqual({ label: "Ouro", className: "rarity-gold" });
    expect(getAugmentRarityInfo(8)).toEqual({ label: "Prismática", className: "rarity-prismatic" });
    expect(getAugmentRarityInfo(null)).toEqual({ label: "Especial", className: "rarity-neutral" });
  });
});
