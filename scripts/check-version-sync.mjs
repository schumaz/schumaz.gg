import { readFileSync } from "node:fs";
import path from "node:path";
import { isMainEntrypoint, parseValueFlag, resolveRepoRoot } from "./cli-utils.mjs";

const DEFAULT_ROOT_DIR = resolveRepoRoot(import.meta.url);

export const MANIFEST_SPECS = [
  { path: "package.json", kind: "json" },
  { path: "src-tauri/tauri.conf.json", kind: "json" },
  { path: "src-tauri/Cargo.toml", kind: "cargo" },
  { path: "src-tauri/crates/schumaz-models/Cargo.toml", kind: "cargo" },
  { path: "src-tauri/crates/schumaz-domain/Cargo.toml", kind: "cargo" },
];

export function extractCargoPackageVersion(tomlContent, fileLabel = "Cargo.toml") {
  const lines = tomlContent.replace(/\r\n/g, "\n").split("\n");
  let inPackage = false;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) {
      continue;
    }
    if (line.startsWith("[")) {
      inPackage = line === "[package]";
      continue;
    }
    if (inPackage) {
      const match = line.match(/^version\s*=\s*"([^"]+)"/);
      if (match) {
        return match[1].trim();
      }
    }
  }

  throw new Error(`Could not find [package] version in ${fileLabel}.`);
}

export function readManifestVersion(rootDir, spec) {
  const fullPath = path.join(rootDir, spec.path);
  const content = readFileSync(fullPath, "utf8");

  if (spec.kind === "json") {
    const parsed = JSON.parse(content);
    const version = typeof parsed.version === "string" ? parsed.version.trim() : "";
    if (!version) {
      throw new Error(`Could not find string "version" in ${spec.path}.`);
    }
    return version;
  }

  if (spec.kind === "cargo") {
    return extractCargoPackageVersion(content, spec.path);
  }

  throw new Error(`Unsupported manifest kind: ${spec.kind}`);
}

export function checkVersionSync({
  rootDir = DEFAULT_ROOT_DIR,
  expectedTag = null,
  specs = MANIFEST_SPECS,
} = {}) {
  const entries = specs.map((spec) => ({
    file: spec.path,
    version: readManifestVersion(rootDir, spec),
  }));

  const expectedVersion = entries[0]?.version;
  const mismatches = entries.filter((entry) => entry.version !== expectedVersion);

  if (mismatches.length > 0) {
    const details = entries.map((e) => `  - ${e.file}: ${e.version}`).join("\n");
    throw new Error(`Manifest version mismatch detected:\n${details}`);
  }

  const canonicalTag = `v${expectedVersion}`;
  if (expectedTag !== null) {
    const cleanedTag = String(expectedTag).trim();
    if (cleanedTag !== canonicalTag) {
      throw new Error(
        `Tag '${cleanedTag}' does not match manifest version '${expectedVersion}' (expected '${canonicalTag}').`
      );
    }
  }

  return {
    version: expectedVersion,
    tag: canonicalTag,
    entries,
  };
}

const CLI_VALUE_FLAGS = {
  "--tag": "tag",
};

export function parseArgs(argv) {
  const options = { tag: null };
  for (let i = 0; i < argv.length; i += 1) {
    const parsed = parseValueFlag(argv, i, CLI_VALUE_FLAGS);
    if (parsed) {
      options[parsed.key] = parsed.value;
      i = parsed.nextIndex;
      continue;
    }
    throw new Error(`Unknown option: ${argv[i]}`);
  }
  return options;
}

function main() {
  const { tag } = parseArgs(process.argv.slice(2));
  const result = checkVersionSync({ expectedTag: tag });
  console.log(
    `[version-sync] All ${result.entries.length} manifests match version ${result.version} (${result.tag}).`
  );
}

if (isMainEntrypoint(import.meta.url)) {
  try {
    main();
  } catch (err) {
    console.error(`[version-sync] ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}
