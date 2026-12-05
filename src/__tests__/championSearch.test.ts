import { describe, expect, it } from "vitest";
import { normalizeChampionSearch } from "../utils/championSearch";

describe("normalizeChampionSearch", () => {
  it("lowercases, strips diacritics, and removes whitespace for space-free matching", () => {
    expect(normalizeChampionSearch("Master Yi")).toBe("masteryi");
    expect(normalizeChampionSearch("  master   yi ")).toBe("masteryi");
    expect(normalizeChampionSearch("Áhrí")).toBe("ahri");
    expect(normalizeChampionSearch("Lee Sin")).toBe("leesin");
    expect(normalizeChampionSearch("Nunu & Willump")).toBe("nunu&willump");
    expect(normalizeChampionSearch("")).toBe("");
  });
});
