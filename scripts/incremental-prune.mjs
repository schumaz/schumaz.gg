import { existsSync, readdirSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { resolveRepoRoot } from "./cli-utils.mjs";

const DEFAULT_ROOT_DIR = resolveRepoRoot(import.meta.url);

export const DEFAULT_KEEP_INCREMENTAL = 3;
const BYTES_PER_GIB = 1024 ** 3;
const SKIP_SCAN_DIRS = new Set(["deps", "build", ".fingerprint", "tmp"]);

export function formatGiB(bytes) {
  return `${(bytes / BYTES_PER_GIB).toFixed(2)} GiB`;
}

export function extractIncrementalCratePrefix(dirName) {
  const match = /^(.+)-([a-z0-9]{8,})$/.exec(dirName);
  return match ? match[1] : null;
}

export function findIncrementalRoots(targetDir) {
  if (!existsSync(targetDir)) {
    return [];
  }

  const roots = [];
  const stack = [{ dir: targetDir, depth: 0 }];

  while (stack.length > 0) {
    const { dir, depth } = stack.pop();
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      if (!entry.isDirectory()) {
        continue;
      }
      const name = entry.name;
      const fullPath = path.join(dir, name);
      if (name === "incremental") {
        roots.push(fullPath);
        continue;
      }
      if (depth >= 3 || SKIP_SCAN_DIRS.has(name) || name.startsWith("flycheck")) {
        continue;
      }
      stack.push({ dir: fullPath, depth: depth + 1 });
    }
  }

  roots.sort((a, b) => a.localeCompare(b));
  return roots;
}

export function inspectIncrementalSessionDir(dirPath) {
  let bytes = 0;
  let newestFileMtimeMs = 0;
  let newestSessionName = "";

  const stack = [{ dir: dirPath, isRoot: true }];

  while (stack.length > 0) {
    const { dir, isRoot } = stack.pop();
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (
          isRoot &&
          /^s-[a-z0-9]+-/.test(entry.name) &&
          entry.name.localeCompare(newestSessionName) > 0
        ) {
          newestSessionName = entry.name;
        }
        stack.push({ dir: fullPath, isRoot: false });
      } else if (entry.isFile()) {
        try {
          const st = statSync(fullPath);
          bytes += st.size;
          if (st.mtimeMs > newestFileMtimeMs) {
            newestFileMtimeMs = st.mtimeMs;
          }
        } catch {
          // Ignore transient files removed concurrently.
        }
      }
    }
  }

  if (newestFileMtimeMs === 0) {
    try {
      newestFileMtimeMs = statSync(dirPath).mtimeMs;
    } catch {
      newestFileMtimeMs = 0;
    }
  }

  return { bytes, newestFileMtimeMs, newestSessionName };
}

export function pruneIncrementalOrphans({
  rootDir = DEFAULT_ROOT_DIR,
  keepPerCrate = DEFAULT_KEEP_INCREMENTAL,
  dryRun = false,
  quiet = false,
} = {}) {
  const targetDir = path.join(rootDir, "src-tauri", "target");
  if (!existsSync(targetDir)) {
    if (!quiet) {
      console.log("[cargo-prune] src-tauri/target does not exist yet; skipping.");
    }
    return {
      status: "skipped-no-target",
      keptCount: 0,
      removedCount: 0,
      freedBytes: 0,
      removedPaths: [],
    };
  }

  const roots = findIncrementalRoots(targetDir);
  let keptCount = 0;
  let removedCount = 0;
  let freedBytes = 0;
  const removedPaths = [];

  for (const incRoot of roots) {
    let entries;
    try {
      entries = readdirSync(incRoot, { withFileTypes: true });
    } catch {
      continue;
    }

    const groups = new Map();
    for (const entry of entries) {
      if (!entry.isDirectory()) {
        continue;
      }
      const cratePrefix = extractIncrementalCratePrefix(entry.name);
      if (!cratePrefix) {
        continue;
      }
      const fullPath = path.join(incRoot, entry.name);
      const stats = inspectIncrementalSessionDir(fullPath);
      const list = groups.get(cratePrefix) ?? [];
      list.push({
        dirName: entry.name,
        fullPath,
        ...stats,
      });
      groups.set(cratePrefix, list);
    }

    for (const list of groups.values()) {
      list.sort(
        (a, b) =>
          b.newestFileMtimeMs - a.newestFileMtimeMs ||
          b.newestSessionName.localeCompare(a.newestSessionName) ||
          b.dirName.localeCompare(a.dirName)
      );

      keptCount += Math.min(keepPerCrate, list.length);
      for (const orphan of list.slice(keepPerCrate)) {
        if (dryRun) {
          removedCount += 1;
          freedBytes += orphan.bytes;
          removedPaths.push(orphan.fullPath);
          continue;
        }

        try {
          rmSync(orphan.fullPath, { recursive: true, force: true });
          removedCount += 1;
          freedBytes += orphan.bytes;
          removedPaths.push(orphan.fullPath);
        } catch (error) {
          console.warn(
            `[cargo-prune] Skipped locked directory ${orphan.fullPath}: ${error.message}`
          );
        }
      }
    }
  }

  if (removedCount === 0) {
    if (!quiet) {
      console.log(
        `[cargo-prune] incremental/ is clean (kept ${keptCount} active session dir(s), 0 orphans).`
      );
    }
    return { status: "clean", keptCount, removedCount: 0, freedBytes: 0, removedPaths: [] };
  }

  if (!quiet) {
    console.log(
      `[cargo-prune] ${dryRun ? "Would remove" : "Removed"} ${removedCount} orphan incremental dir(s) ` +
        `(kept ${keptCount}, ${dryRun ? "potential savings" : "freed"} ${formatGiB(freedBytes)}; deps/ untouched).`
    );
  }

  return { status: "pruned", keptCount, removedCount, freedBytes, removedPaths };
}
