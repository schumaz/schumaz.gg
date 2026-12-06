import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { isMainEntrypoint, resolveRepoRoot } from "./cli-utils.mjs";

const DEFAULT_ROOT_DIR = resolveRepoRoot(import.meta.url);

export const RUST_MAX_LINES = 350;
export const TS_MAX_LINES = 250;
export const CSS_MAX_LINES = 450;
export const MJS_MAX_LINES = 350;
export const EXCLUDED_FILES = new Set(["src/types/bindings.ts"]);

// Strict 350/250 ceiling on Rust and TS/TSX; pre-existing CSS (>450) and MJS (>350)
// files are capped here to prevent growth until modularized.
export const LEGACY_BASELINE = {
  "scripts/build-desktop.mjs": 436,
  "scripts/generate-release-notes.mjs": 401,
  "scripts/sweep-cargo-target.mjs": 487,
  "src/components/ui/RuneTree.css": 507,
  "src/features/profile/MatchScoreboard.css": 630,
  "src/styles/TierListShared.css": 457,
  "src/styles/cards-controls.css": 470,
  "src/styles/tokens-shell.css": 554,
};

export function countFileLines(content) {
  if (!content) {
    return 0;
  }
  const lines = content.split(/\r?\n/);
  if (lines[lines.length - 1] === "") {
    lines.pop();
  }
  return lines.length;
}

function collectTargets(dir, limitsByExt, out = []) {
  if (!existsSync(dir)) {
    return out;
  }
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name === "target" || entry.name === "dist") {
        continue;
      }
      collectTargets(fullPath, limitsByExt, out);
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name);
      if (Object.hasOwn(limitsByExt, ext)) {
        out.push({ fullPath, baseLimit: limitsByExt[ext] });
      }
    }
  }
  return out;
}

export function toPosixRelative(rootDir, fullPath) {
  return path.relative(rootDir, fullPath).replace(/\\/g, "/");
}

export function checkLineLimits({
  rootDir = DEFAULT_ROOT_DIR,
  strict = false,
  baseline = LEGACY_BASELINE,
} = {}) {
  const rustDir = path.join(rootDir, "src-tauri", "src");
  const rustCratesDir = path.join(rootDir, "src-tauri", "crates");
  const frontendDir = path.join(rootDir, "src");
  const scriptsDir = path.join(rootDir, "scripts");

  if (!existsSync(rustDir)) {
    throw new Error(`Rust source directory not found: ${rustDir}`);
  }
  if (!existsSync(frontendDir)) {
    throw new Error(`Frontend source directory not found: ${frontendDir}`);
  }

  const targets = [
    ...collectTargets(rustDir, { ".rs": RUST_MAX_LINES }),
    ...(existsSync(rustCratesDir)
      ? collectTargets(rustCratesDir, { ".rs": RUST_MAX_LINES })
      : []),
    ...collectTargets(frontendDir, {
      ".ts": TS_MAX_LINES,
      ".tsx": TS_MAX_LINES,
      ".css": CSS_MAX_LINES,
    }),
    ...(existsSync(scriptsDir)
      ? collectTargets(scriptsDir, { ".mjs": MJS_MAX_LINES })
      : []),
  ];

  const violations = [];
  const grandfathered = [];
  let checkedCount = 0;

  for (const { fullPath, baseLimit } of targets) {
    const relPath = toPosixRelative(rootDir, fullPath);
    if (EXCLUDED_FILES.has(relPath)) {
      continue;
    }

    checkedCount += 1;
    const lineCount = countFileLines(readFileSync(fullPath, "utf8"));
    const baselineCap = !strict ? baseline[relPath] : undefined;
    const effectiveLimit =
      typeof baselineCap === "number" ? Math.max(baseLimit, baselineCap) : baseLimit;

    if (lineCount > effectiveLimit) {
      violations.push({
        file: relPath,
        lines: lineCount,
        limit: effectiveLimit,
        baseLimit,
        isBaselineRegression: typeof baselineCap === "number",
      });
    } else if (lineCount > baseLimit) {
      grandfathered.push({
        file: relPath,
        lines: lineCount,
        cap: baselineCap,
        baseLimit,
      });
    }
  }

  violations.sort((a, b) => a.file.localeCompare(b.file));
  grandfathered.sort((a, b) => a.file.localeCompare(b.file));

  return { checkedCount, violations, grandfathered };
}

function main() {
  const strict = process.argv.includes("--strict");
  const { checkedCount, violations, grandfathered } = checkLineLimits({ strict });

  console.log(
    `[line-limits] Checked ${checkedCount} files (Rust <= ${RUST_MAX_LINES}, TS/TSX <= ${TS_MAX_LINES}, CSS <= ${CSS_MAX_LINES}, MJS <= ${MJS_MAX_LINES}, mode=${strict ? "strict" : "baseline"}).`
  );

  if (grandfathered.length > 0) {
    console.log(`[line-limits] Legacy baseline files (${grandfathered.length}):`);
    for (const item of grandfathered) {
      console.log(`  - ${item.file}: ${item.lines}/${item.cap} lines (target <= ${item.baseLimit})`);
    }
  }

  if (violations.length > 0) {
    console.error(`\n[line-limits] Found ${violations.length} file(s) exceeding line limits:`);
    for (const item of violations) {
      const suffix = item.isBaselineRegression
        ? ` (exceeded legacy baseline cap; target <= ${item.baseLimit})`
        : "";
      console.error(`  - ${item.file}: ${item.lines} lines (limit ${item.limit})${suffix}`);
    }
    process.exit(1);
  }

  console.log("[line-limits] All files are within allowed limits.");
}

if (isMainEntrypoint(import.meta.url)) {
  main();
}
