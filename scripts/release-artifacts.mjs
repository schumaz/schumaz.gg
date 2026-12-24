import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { normalizeTag } from "./generate-release-notes.mjs";

export const DEFAULT_GITHUB_REPO = "schumaz/schumaz.gg";
export const EXCLUDED_CHECKSUM_FILES = new Set(["SHA256SUMS.txt", "latest.json"]);

export function derivePortableFileName(setupFileName, productName, version, target) {
  if (setupFileName && /-setup\.exe$/i.test(setupFileName)) {
    return setupFileName.replace(/-setup\.exe$/i, "-portable.exe");
  }
  const arch = target?.includes("aarch64") || (!target && process.arch === "arm64") ? "arm64" : "x64";
  return `${productName}_${version}_${arch}-portable.exe`;
}

export function derivePlatformKey(target, hostArch = process.arch) {
  if (target?.includes("aarch64") || (!target && hostArch === "arm64")) {
    return "windows-aarch64";
  }
  return "windows-x86_64";
}

export function defaultReleaseTag(version) {
  return normalizeTag(version);
}

export function defaultReleaseNotes(version) {
  return `Release v${version} — Automated Champion Select runes, summoner spells & item sets, Ranked & ARAM/ARAM Mayhem builds, and Summoner Profile analytics.`;
}

export function buildReleaseAssetUrl(tag, assetFileName, repoSlug = DEFAULT_GITHUB_REPO) {
  const cleanRepo = repoSlug.replace(/^\/+|\/+$/g, "");
  return `https://github.com/${cleanRepo}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(assetFileName)}`;
}

export function createUpdaterManifest({
  version,
  notes,
  pubDate = new Date().toISOString(),
  platformKey,
  url,
  signature,
}) {
  const trimmedSignature = signature.trim();
  if (!trimmedSignature) {
    throw new Error("Updater signature cannot be empty when generating latest.json");
  }
  return {
    version,
    notes: notes ?? defaultReleaseNotes(version),
    pub_date: pubDate,
    platforms: {
      [platformKey]: {
        signature: trimmedSignature,
        url,
      },
    },
  };
}

export function resolveReleaseNotes({ version, notes, notesFile, cwd }) {
  if (notesFile) {
    const resolvedPath = path.isAbsolute(notesFile) ? notesFile : path.resolve(cwd, notesFile);
    if (!existsSync(resolvedPath)) {
      throw new Error(`Notes file not found: ${resolvedPath}`);
    }
    const content = readFileSync(resolvedPath, "utf8").trim();
    if (!content) {
      throw new Error(`Notes file is empty: ${resolvedPath}`);
    }
    return content;
  }
  if (typeof notes === "string" && notes.trim().length > 0) {
    return notes.trim();
  }
  return defaultReleaseNotes(version);
}

export function sha256File(filePath) {
  const hash = createHash("sha256");
  hash.update(readFileSync(filePath));
  return hash.digest("hex");
}

export function getChecksumArtifactNames(distReleaseDir) {
  return readdirSync(distReleaseDir)
    .filter((name) => !EXCLUDED_CHECKSUM_FILES.has(name))
    .sort((a, b) => a.localeCompare(b));
}

export function writeSha256Sums(distReleaseDir) {
  const artifactNames = getChecksumArtifactNames(distReleaseDir);
  const checksumLines = artifactNames.map((name) => {
    const fullPath = path.join(distReleaseDir, name);
    return `${sha256File(fullPath)}  ${name}`;
  });
  writeFileSync(
    path.join(distReleaseDir, "SHA256SUMS.txt"),
    `${checksumLines.join("\n")}\n`,
    "utf8"
  );
  return artifactNames;
}

export function writeLatestManifest({
  distReleaseDir,
  version,
  tag,
  notes,
  setupFileName,
  sigFilePath,
  target,
  repoSlug = process.env.GITHUB_REPOSITORY || DEFAULT_GITHUB_REPO,
  pubDate = new Date().toISOString(),
}) {
  if (!existsSync(sigFilePath)) {
    throw new Error(`Expected updater signature not found: ${sigFilePath}`);
  }
  const signature = readFileSync(sigFilePath, "utf8");
  const resolvedTag = tag || defaultReleaseTag(version);
  const platformKey = derivePlatformKey(target);
  const manifest = createUpdaterManifest({
    version,
    notes,
    pubDate,
    platformKey,
    url: buildReleaseAssetUrl(resolvedTag, setupFileName, repoSlug),
    signature,
  });

  const manifestPath = path.join(distReleaseDir, "latest.json");
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  return manifest;
}

export function findNsisSetupFile(dir, version) {
  if (!existsSync(dir)) {
    throw new Error(`NSIS directory not found: ${dir}`);
  }

  const candidates = readdirSync(dir)
    .filter((name) => name.toLowerCase().endsWith("-setup.exe"))
    .map((name) => ({
      name,
      fullPath: path.join(dir, name),
      mtimeMs: statSync(path.join(dir, name)).mtimeMs,
    }))
    .sort((a, b) => b.mtimeMs - a.mtimeMs);

  const versionMatches = version
    ? candidates.filter((entry) => entry.name.includes(version))
    : candidates;

  const chosen = versionMatches[0] ?? candidates[0];
  if (!chosen) {
    throw new Error(`No *-setup.exe installer found in ${dir}`);
  }
  return chosen;
}

export function printArtifactsSummary(distReleaseDir, fileNames) {
  console.log("\nRelease artifacts in dist-release/:");
  for (const name of fileNames) {
    const sizeMb = (statSync(path.join(distReleaseDir, name)).size / (1024 * 1024)).toFixed(2);
    console.log(`  - ${name} (${sizeMb} MB)`);
  }
}

export function packageExistingArtifacts({
  distReleaseDir,
  version,
  releaseTag,
  releaseNotes,
  noSign,
  target,
}) {
  const generatedExtraFiles = [];
  if (!noSign) {
    const setupEntry = findNsisSetupFile(distReleaseDir, version);
    const sigFilePath = path.join(distReleaseDir, `${setupEntry.name}.sig`);
    writeLatestManifest({
      distReleaseDir,
      version,
      tag: releaseTag,
      notes: releaseNotes,
      setupFileName: setupEntry.name,
      sigFilePath,
      target,
    });
    generatedExtraFiles.push("latest.json");
  }
  const checksummedArtifacts = writeSha256Sums(distReleaseDir);
  generatedExtraFiles.push("SHA256SUMS.txt");
  printArtifactsSummary(distReleaseDir, [...checksummedArtifacts, ...generatedExtraFiles]);
}
