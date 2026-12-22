import { describe, expect, it } from "vitest";
import { normalizeChampionSearch } from "../utils/championSearch";

describe("normalizeChampionSearch", () => {
  it("lowercases, strips diacritics, and removes non-alphanumeric characters for punctuation-free matching", () => {
    expect(normalizeChampionSearch("Master Yi")).toBe("masteryi");
    expect(normalizeChampionSearch("  master   yi ")).toBe("masteryi");
    expect(normalizeChampionSearch("Áhrí")).toBe("ahri");
    expect(normalizeChampionSearch("Lee Sin")).toBe("leesin");
    expect(normalizeChampionSearch("Nunu & Willump")).toBe("nunuwillump");
    expect(normalizeChampionSearch("Kai'Sa")).toBe("kaisa");
    expect(normalizeChampionSearch("Kha'Zix")).toBe("khazix");
    expect(normalizeChampionSearch("K'Sante")).toBe("ksante");
    expect(normalizeChampionSearch("Dr. Mundo")).toBe("drmundo");
    expect(normalizeChampionSearch("")).toBe("");
  });
});
