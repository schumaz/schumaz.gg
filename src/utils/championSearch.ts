const MAX_CACHE_ENTRIES = 1024;
const normalizedCache = new Map<string, string>();

/**
 * Normalizes a champion search query or name by lowercasing, stripping
 * diacritics, and removing all non-alphanumeric characters so queries like
 * `"masteryi"` or `"kaisa"` match `"Master Yi"` and `"Kai'Sa"`.
 */
export function normalizeChampionSearch(value: string): string {
  const cached = normalizedCache.get(value);
  if (cached !== undefined) return cached;
  const normalized = value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]/g, "");
  if (normalizedCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = normalizedCache.keys().next().value;
    if (oldestKey !== undefined) {
      normalizedCache.delete(oldestKey);
    }
  }
  normalizedCache.set(value, normalized);
  return normalized;
}
