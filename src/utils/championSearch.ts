/**
 * Normalizes a champion search query or name by lowercasing, stripping
 * diacritics, and removing all non-alphanumeric characters so queries like
 * `"masteryi"` or `"kaisa"` match `"Master Yi"` and `"Kai'Sa"`.
 */
export function normalizeChampionSearch(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]/g, "");
}
