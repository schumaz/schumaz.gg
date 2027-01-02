import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { isMainEntrypoint, parseValueFlag, resolveRepoRoot } from "./cli-utils.mjs";
import {
  buildReleaseAssetUrl,
  createUpdaterManifest,
  DEFAULT_GITHUB_REPO,
  defaultReleaseNotes,
  defaultReleaseTag,
  derivePlatformKey,
  derivePortableFileName,
  EXCLUDED_CHECKSUM_FILES,
  findNsisSetupFile,
  getChecksumArtifactNames,
  packageExistingArtifacts,
  printArtifactsSummary,
  resolveReleaseNotes as resolveReleaseNotesBase,
  sha256File,
  writeLatestManifest,
  writeSha256Sums,
} from "./release-artifacts.mjs";

const ROOT_DIR = resolveRepoRoot(import.meta.url);

export {
  buildReleaseAssetUrl,
  createUpdaterManifest,
  DEFAULT_GITHUB_REPO,
  defaultReleaseNotes,
  defaultReleaseTag,
  derivePlatformKey,
  derivePortableFileName,
  EXCLUDED_CHECKSUM_FILES,
  getChecksumArtifactNames,
  sha256File,
  writeLatestManifest,
  writeSha256Sums,
};

export function resolveReleaseNotes(options) {
  return resolveReleaseNotesBase({ cwd: ROOT_DIR, ...options });
}

function printHelp() {
  console.log(`Usage: node scripts/build-desktop.mjs [options]

Builds the Windows NSIS installer and Portable executable into dist-release/.

Options:
  --no-sign            Skip updater/binary signing for local unsigned testing
  --skip-frontend      Skip running 'npm run build' (reuses existing dist/)
  --locked             Pass '--locked' to Cargo via 'tauri build -- --locked'
  --only <target>      Build only 'nsis' or 'portable' artifact (for parallel CI)
  --package-only       Generate latest.json & SHA256SUMS.txt from existing dist-release/
  --target <triple>    Cargo target triple (defaults to host target)
  --tag <tag>          GitHub release tag used in latest.json URL (default: v<version>)
  --notes <text>       Release notes string embedded in latest.json
  --notes-file <path>  Path to UTF-8 file containing release notes for latest.json
  -h, --help           Show this help message
`);
}

const CLI_VALUE_FLAGS = {
  "--only": "only",
  "--target": "target",
  "--tag": "tag",
  "--notes": "notes",
  "--notes-file": "notesFile",
};

const VALID_ONLY_TARGETS = new Set(["nsis", "portable"]);

export function parseCliArgs(argv) {
  const options = {
    help: false,
    noSign: false,
    skipFrontend: false,
    locked: false,
    packageOnly: false,
    only: null,
    target: null,
    tag: null,
    notes: null,
    notesFile: null,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--no-sign") {
      options.noSign = true;
      continue;
    }
    if (arg === "--skip-frontend") {
      options.skipFrontend = true;
      continue;
    }
    if (arg === "--locked") {
      options.locked = true;
      continue;
    }
    if (arg === "--package-only") {
      options.packageOnly = true;
      continue;
    }
    if (arg === "-h" || arg === "--help") {
      options.help = true;
      return options;
    }
    const parsed = parseValueFlag(argv, i, CLI_VALUE_FLAGS);
    if (parsed) {
      options[parsed.key] = parsed.value;
      i = parsed.nextIndex;
      continue;
    }
    throw new Error(`Unknown option: ${arg}`);
  }

  if (options.only !== null && !VALID_ONLY_TARGETS.has(options.only)) {
    throw new Error(`Invalid --only value '${options.only}'. Expected 'nsis' or 'portable'.`);
  }
  if (options.packageOnly && options.only !== null) {
    throw new Error("--package-only cannot be combined with --only.");
  }

  return options;
}

function loadEnvIfNeeded() {
  const envPath = path.join(ROOT_DIR, ".env");
  if (existsSync(envPath) && typeof process.loadEnvFile === "function") {
    try {
      process.loadEnvFile(envPath);
    } catch {
      // Ignore if already loaded or unreadable
    }
  }
}

function readPackageMetadata() {
  const tauriConfPath = path.join(ROOT_DIR, "src-tauri", "tauri.conf.json");
  const cargoTomlPath = path.join(ROOT_DIR, "src-tauri", "Cargo.toml");

  const tauriConf = JSON.parse(readFileSync(tauriConfPath, "utf8"));
  const cargoToml = readFileSync(cargoTomlPath, "utf8");
  const nameMatch = cargoToml.match(/^\s*name\s*=\s*"([^"]+)"/m);
  if (!nameMatch) {
    throw new Error("Could not determine Cargo package name from src-tauri/Cargo.toml");
  }

  return {
    productName: tauriConf.productName || nameMatch[1],
    version: tauriConf.version,
    binName: nameMatch[1],
  };
}

function runCommand(command, args, label) {
  console.log(`\n==> ${label}`);
  const result = spawnSync(command, args, {
    cwd: ROOT_DIR,
    stdio: "inherit",
    env: process.env,
  });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(`${label} failed with exit code ${result.status}`);
  }
}

function runNpmBuild() {
  if (process.platform === "win32") {
    runCommand("cmd.exe", ["/d", "/s", "/c", "npm", "run", "build"], "Building frontend (npm run build)");
  } else {
    runCommand("npm", ["run", "build"], "Building frontend (npm run build)");
  }
}

function runTauriBuild(args, label) {
  const tauriCliPath = path.join(ROOT_DIR, "node_modules", "@tauri-apps", "cli", "tauri.js");
  if (!existsSync(tauriCliPath)) {
    throw new Error(`Tauri CLI not found at ${tauriCliPath}. Run npm install first.`);
  }
  runCommand(process.execPath, [tauriCliPath, "build", ...args], label);
}

function main() {
  const options = parseCliArgs(process.argv.slice(2));
  if (options.help) {
    printHelp();
    return;
  }

  loadEnvIfNeeded();

  const { productName, version, binName } = readPackageMetadata();
  const releaseTag = options.tag || defaultReleaseTag(version);
  const releaseNotes = resolveReleaseNotes({
    version,
    notes: options.notes,
    notesFile: options.notesFile,
  });
  const distReleaseDir = path.join(ROOT_DIR, "dist-release");

  if (options.packageOnly) {
    packageExistingArtifacts({
      distReleaseDir,
      version,
      releaseTag,
      releaseNotes,
      noSign: options.noSign,
      target: options.target,
    });
    return;
  }

  if (process.platform !== "win32") {
    throw new Error("scripts/build-desktop.mjs targets Windows NSIS & Portable builds.");
  }

  const buildNsis = options.only === null || options.only === "nsis";
  const buildPortable = options.only === null || options.only === "portable";

  if (buildNsis && !options.noSign && !process.env.TAURI_SIGNING_PRIVATE_KEY) {
    throw new Error(
      "TAURI_SIGNING_PRIVATE_KEY is not set. Set it in .env / environment for signed release artifacts, or pass --no-sign for local unsigned builds."
    );
  }

  const targetReleaseDir = options.target
    ? path.join(ROOT_DIR, "src-tauri", "target", options.target, "release")
    : path.join(ROOT_DIR, "src-tauri", "target", "release");

  rmSync(distReleaseDir, { recursive: true, force: true });
  mkdirSync(distReleaseDir, { recursive: true });

  const overrideConfigPath = path.join(
    tmpdir(),
    `schumazgg-tauri-build-${process.pid}-${Date.now()}.json`
  );
  const overrideConfig = {
    build: { beforeBuildCommand: "" },
    ...(options.noSign || !buildNsis ? { bundle: { createUpdaterArtifacts: false } } : {}),
  };
  writeFileSync(overrideConfigPath, JSON.stringify(overrideConfig, null, 2), "utf8");

  try {
    if (!options.skipFrontend) {
      runNpmBuild();
    } else if (!existsSync(path.join(ROOT_DIR, "dist", "index.html"))) {
      throw new Error("--skip-frontend was set, but dist/index.html was not found.");
    }

    const commonTauriArgs = ["--config", overrideConfigPath];
    if (options.target) {
      commonTauriArgs.push("--target", options.target);
    }
    if (options.noSign || !buildNsis) {
      commonTauriArgs.push("--no-sign");
    }
    const cargoPassThroughArgs = options.locked ? ["--", "--locked"] : [];

    let setupEntry = null;
    const producedFiles = [];

    if (buildNsis) {
      runTauriBuild(
        ["--bundles", "nsis", ...commonTauriArgs, ...cargoPassThroughArgs],
        `Building Windows NSIS installer (${options.noSign ? "unsigned" : "signed"})`
      );
      const nsisDir = path.join(targetReleaseDir, "bundle", "nsis");
      setupEntry = findNsisSetupFile(nsisDir, version);
      copyFileSync(setupEntry.fullPath, path.join(distReleaseDir, setupEntry.name));
      producedFiles.push(setupEntry.name);

      const sigFileName = `${setupEntry.name}.sig`;
      const srcSigPath = path.join(nsisDir, sigFileName);
      if (existsSync(srcSigPath)) {
        copyFileSync(srcSigPath, path.join(distReleaseDir, sigFileName));
        producedFiles.push(sigFileName);
      } else if (!options.noSign) {
        throw new Error(`Expected updater signature not found: ${srcSigPath}`);
      }
    }

    if (buildPortable) {
      runTauriBuild(
        ["--features", "portable", "--no-bundle", ...commonTauriArgs, ...cargoPassThroughArgs],
        "Building Windows Portable executable (--features portable)"
      );
      const portableSrcPath = path.join(targetReleaseDir, `${binName}.exe`);
      if (!existsSync(portableSrcPath)) {
        throw new Error(`Portable binary not found at ${portableSrcPath}`);
      }
      const portableFileName = derivePortableFileName(
        setupEntry?.name ?? null,
        productName,
        version,
        options.target
      );
      copyFileSync(portableSrcPath, path.join(distReleaseDir, portableFileName));
      producedFiles.push(portableFileName);
    }

    if (options.only === null) {
      packageExistingArtifacts({
        distReleaseDir,
        version,
        releaseTag,
        releaseNotes,
        noSign: options.noSign,
        target: options.target,
      });
    } else {
      printArtifactsSummary(distReleaseDir, producedFiles);
    }
  } finally {
    rmSync(overrideConfigPath, { force: true });
  }
}

if (isMainEntrypoint(import.meta.url)) {
  try {
    main();
  } catch (err) {
    console.error(`\n[build-desktop] Error: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}
