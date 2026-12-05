/**
 * Normalizes a champion search query or name by lowercasing, stripping
 * diacritics, and removing all whitespace so space-free queries like
 * `"masteryi"` match `"Master Yi"`.
 */
export function normalizeChampionSearch(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, "");
}
