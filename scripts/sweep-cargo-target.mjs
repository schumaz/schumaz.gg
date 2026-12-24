import { existsSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { isMainEntrypoint, parseValueFlag, resolveRepoRoot } from "./cli-utils.mjs";
import {
  DEFAULT_KEEP_INCREMENTAL,
  formatGiB,
  pruneIncrementalOrphans,
} from "./incremental-prune.mjs";

export {
  DEFAULT_KEEP_INCREMENTAL,
  extractIncrementalCratePrefix,
  findIncrementalRoots,
  formatGiB,
  inspectIncrementalSessionDir,
  pruneIncrementalOrphans,
} from "./incremental-prune.mjs";

const DEFAULT_ROOT_DIR = resolveRepoRoot(import.meta.url);

export const DEFAULT_SWEEP_DAYS = 30;

const SWEEP_VALUE_FLAGS = {
  "--keep-incremental": "keepIncremental",
  "--time": "timeDays",
};

function parsePositiveInt(raw, flagName) {
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`Invalid positive integer for ${flagName}: ${raw}`);
  }
  return parsed;
}

export function parseSweepArgs(argv) {
  let pruneIncrementalFlag = false;
  let keepIncrementalSet = false;
  let keepIncremental = DEFAULT_KEEP_INCREMENTAL;
  let timeDays = null;
  let toolchains = false;
  let dryRun = false;
  let allowMissing = false;
  let quiet = false;
  let help = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--maxsize" || arg.startsWith("--maxsize=")) {
      throw new Error(
        "--maxsize was removed because it deletes active deps/ artifacts by oldest mtime; use --prune-incremental, --time <days>, or --toolchains instead."
      );
    }

    const parsed = parseValueFlag(argv, i, SWEEP_VALUE_FLAGS);
    if (parsed) {
      const value = parsePositiveInt(parsed.value, parsed.flag);
      if (parsed.key === "keepIncremental") {
        keepIncremental = value;
        keepIncrementalSet = true;
      } else {
        timeDays = value;
      }
      i = parsed.nextIndex;
      continue;
    }

    if (arg === "--prune-incremental") {
      pruneIncrementalFlag = true;
    } else if (arg === "--toolchains") {
      toolchains = true;
    } else if (arg === "--dry-run" || arg === "-d") {
      dryRun = true;
    } else if (arg === "--allow-missing") {
      allowMissing = true;
    } else if (arg === "--quiet" || arg === "-q") {
      quiet = true;
    } else if (arg === "--help" || arg === "-h") {
      help = true;
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }

  const pruneIncremental =
    pruneIncrementalFlag || keepIncrementalSet || (timeDays === null && !toolchains);

  return {
    pruneIncremental,
    keepIncremental,
    timeDays,
    toolchains,
    dryRun,
    allowMissing,
    quiet,
    help,
  };
}

export function measureDirBytes(dirPath) {
  if (!existsSync(dirPath)) {
    return 0;
  }

  let total = 0;
  const stack = [dirPath];

  while (stack.length > 0) {
    const current = stack.pop();
    let entries;
    try {
      entries = readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(fullPath);
      } else if (entry.isFile()) {
        try {
          total += statSync(fullPath).size;
        } catch {
          // Ignore transient files removed concurrently.
        }
      }
    }
  }

  return total;
}

export function buildCargoSweepArgs({
  timeDays = null,
  toolchains = false,
  dryRun = false,
  projectDir = "src-tauri",
}) {
  const args = ["sweep"];
  if (toolchains) {
    args.push("--toolchains");
  }
  if (timeDays !== null) {
    args.push("--time", String(timeDays));
  }
  if (dryRun) {
    args.push("--dry-run");
  }
  args.push(projectDir);
  return args;
}

export function isCargoSweepInstalled(run = spawnSync) {
  const probe = run("cargo", ["sweep", "--version"], {
    encoding: "utf8",
    stdio: "pipe",
  });
  return probe.status === 0;
}

export function runCargoTargetMaintenance({
  rootDir = DEFAULT_ROOT_DIR,
  pruneIncremental = true,
  keepIncremental = DEFAULT_KEEP_INCREMENTAL,
  timeDays = null,
  toolchains = false,
  dryRun = false,
  allowMissing = false,
  quiet = false,
  run = spawnSync,
} = {}) {
  const targetDir = path.join(rootDir, "src-tauri", "target");
  if (!existsSync(targetDir)) {
    if (!quiet) {
      console.log("[cargo-sweep] src-tauri/target does not exist yet; skipping.");
    }
    return {
      status: "skipped-no-target",
      pruneResult: {
        status: "skipped-no-target",
        keptCount: 0,
        removedCount: 0,
        freedBytes: 0,
        removedPaths: [],
      },
      sweepStatus: "skipped-no-target",
    };
  }

  const pruneResult = pruneIncremental
    ? pruneIncrementalOrphans({
        rootDir,
        keepPerCrate: keepIncremental,
        dryRun,
        quiet,
      })
    : null;

  if (timeDays === null && !toolchains) {
    return {
      status: pruneResult?.status ?? "clean",
      pruneResult,
      sweepStatus: "not-requested",
    };
  }

  if (!isCargoSweepInstalled(run)) {
    const message =
      "[cargo-sweep] cargo-sweep is not installed. Run 'cargo install cargo-sweep --locked' to enable time/toolchain cleanup.";
    if (allowMissing) {
      if (!quiet) {
        console.warn(message);
      }
      return {
        status: "skipped-missing-tool",
        pruneResult,
        sweepStatus: "skipped-missing-tool",
      };
    }
    throw new Error(message);
  }

  const beforeBytes = dryRun ? 0 : measureDirBytes(targetDir);
  const args = buildCargoSweepArgs({
    timeDays,
    toolchains,
    dryRun,
    projectDir: "src-tauri",
  });
  if (!quiet) {
    console.log(`[cargo-sweep] Running cargo ${args.join(" ")}...`);
  }

  const result = run("cargo", args, {
    cwd: rootDir,
    stdio: "inherit",
  });

  if (result.status !== 0) {
    throw new Error(`cargo sweep exited with code ${result.status ?? 1}`);
  }

  if (!dryRun && !quiet) {
    const afterBytes = measureDirBytes(targetDir);
    const freedBytes = Math.max(0, beforeBytes - afterBytes);
    console.log(
      `[cargo-sweep] Done: ${formatGiB(beforeBytes)} -> ${formatGiB(afterBytes)} (freed ${formatGiB(freedBytes)}).`
    );
  }

  return {
    status: "swept",
    pruneResult,
    sweepStatus: "swept",
  };
}

export const runCargoSweep = runCargoTargetMaintenance;

function printHelp() {
  console.log(`Usage: node scripts/sweep-cargo-target.mjs [options]

Maintains src-tauri/target by pruning orphan incremental/ session folders while keeping deps/ intact.

Options:
  --prune-incremental        Prune orphan incremental/ session dirs (default when no sweep flag is set)
  --keep-incremental <N>     Keep newest N incremental session dirs per crate (default: ${DEFAULT_KEEP_INCREMENTAL})
  --time <DAYS>              Also run 'cargo sweep --time <DAYS>' on stale artifacts
  --toolchains               Also run 'cargo sweep --toolchains' on uninstalled rustc toolchains
  -d, --dry-run              Preview deletions without removing files
  --allow-missing            Warn and exit 0 if cargo-sweep is not installed
  -q, --quiet                Suppress informational messages
  -h, --help                 Show this help message
`);
}

function main() {
  const options = parseSweepArgs(process.argv.slice(2));
  if (options.help) {
    printHelp();
    return;
  }
  runCargoTargetMaintenance(options);
}

if (isMainEntrypoint(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(`[cargo-sweep] ${error.message}`);
    process.exit(1);
  }
}
