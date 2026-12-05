import { describe, expect, it } from "vitest";
import { translate } from "../i18n";
import {
  getAugmentRarityClass,
  getAugmentRarityFilterOptions,
  getAugmentRarityMeta,
} from "../utils/augmentRarity";

describe("augmentRarity", () => {
  it("maps canonical 1/4/8 rarities to CSS classes with customizable fallback", () => {
    expect(getAugmentRarityClass(1)).toBe("rarity-silver");
    expect(getAugmentRarityClass(4)).toBe("rarity-gold");
    expect(getAugmentRarityClass(8)).toBe("rarity-prismatic");
    expect(getAugmentRarityClass(undefined)).toBe("");
    expect(getAugmentRarityClass(null, "rarity-neutral")).toBe("rarity-neutral");
    expect(getAugmentRarityClass(99, "rarity-neutral")).toBe("rarity-neutral");
  });

  it("resolves mode-specific localized rarity metadata and returns null for unknown values", () => {
    const pt = (key: Parameters<typeof translate>[1], params?: Parameters<typeof translate>[2]) =>
      translate("pt_BR", key, params);

    expect(getAugmentRarityMeta(1, pt, "arena")).toEqual({
      className: "rarity-silver",
      label: "Prata",
    });
    expect(getAugmentRarityMeta(4, pt, "arena")).toEqual({
      className: "rarity-gold",
      label: "Ouro",
    });
    expect(getAugmentRarityMeta(8, pt, "arena")).toEqual({
      className: "rarity-prismatic",
      label: "Prismático",
    });
    expect(getAugmentRarityMeta(8, pt, "aram")).toEqual({
      className: "rarity-prismatic",
      label: "Prismática",
    });
    expect(getAugmentRarityMeta(0, pt, "arena")).toBeNull();
    expect(getAugmentRarityMeta(undefined, pt, "aram")).toBeNull();
  });

  it("builds segmented filter options for Arena and ARAM Mayhem", () => {
    const en = (key: Parameters<typeof translate>[1], params?: Parameters<typeof translate>[2]) =>
      translate("en_US", key, params);

    expect(getAugmentRarityFilterOptions(en, "arena")).toEqual([
      { id: "all", label: "All", dot: "" },
      { id: 1, label: "Silver", dot: "dot-silver" },
      { id: 4, label: "Gold", dot: "dot-gold" },
      { id: 8, label: "Prismatic", dot: "dot-prismatic" },
    ]);
  });
});
