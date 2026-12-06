import path from "node:path";
import { fileURLToPath } from "node:url";

/** Resolves the repository root assuming the caller resides directly under `scripts/`. */
export function resolveRepoRoot(importMetaUrl) {
  return path.resolve(path.dirname(fileURLToPath(importMetaUrl)), "..");
}

/** Returns true when the given ESM module URL is the active Node entrypoint. */
export function isMainEntrypoint(importMetaUrl) {
  return Boolean(
    process.argv[1] &&
      path.resolve(process.argv[1]) === path.resolve(fileURLToPath(importMetaUrl))
  );
}

/** Reads the required argument following a `--flag` CLI option. */
export function readOptionValue(argv, index, flagName) {
  const value = argv[index + 1];
  if (!value || value.startsWith("-")) {
    throw new Error(`Missing value for ${flagName}`);
  }
  return value;
}

/**
 * Matches `--flag value` or `--flag=value` against a `{ "--flag": "key" }` table.
 * Throws when a known flag has a missing or empty value; returns `null` if unmatched.
 */
export function parseValueFlag(argv, index, valueFlags) {
  const arg = argv[index];
  if (Object.hasOwn(valueFlags, arg)) {
    return {
      flag: arg,
      key: valueFlags[arg],
      value: readOptionValue(argv, index, arg),
      nextIndex: index + 1,
    };
  }

  const eqIndex = arg.indexOf("=");
  if (eqIndex > 0) {
    const flagName = arg.slice(0, eqIndex);
    if (Object.hasOwn(valueFlags, flagName)) {
      const value = arg.slice(eqIndex + 1);
      if (!value) {
        throw new Error(`Missing value for ${flagName}`);
      }
      return {
        flag: flagName,
        key: valueFlags[flagName],
        value,
        nextIndex: index,
      };
    }
  }

  return null;
}
