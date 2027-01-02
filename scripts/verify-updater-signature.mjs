import { createHash, createPublicKey, verify } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { isMainEntrypoint, parseValueFlag, resolveRepoRoot } from "./cli-utils.mjs";
import { buildReleaseAssetUrl, DEFAULT_GITHUB_REPO } from "./release-artifacts.mjs";

const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

function decodeMinisignPubKey(encodedPubKey) {
  const text = Buffer.from(encodedPubKey.trim(), "base64").toString("utf8").trim();
  const lines = text.split(/\r?\n/).filter(Boolean);
  if (lines.length < 2) {
    throw new Error("Invalid minisign public key format: expected at least 2 lines.");
  }
  const raw = Buffer.from(lines[1].trim(), "base64");
  if (raw.length !== 42) {
    throw new Error(`Invalid minisign public key length: expected 42 bytes, got ${raw.length}.`);
  }
  const alg = raw.subarray(0, 2).toString("ascii");
  if (alg !== "Ed") {
    throw new Error(`Unsupported minisign public key algorithm: '${alg}'.`);
  }
  const keyId = raw.subarray(2, 10);
  const rawKey = raw.subarray(10, 42);
  const publicKey = createPublicKey({
    key: Buffer.concat([ED25519_SPKI_PREFIX, rawKey]),
    format: "der",
    type: "spki",
  });
  return { keyId, publicKey };
}

function decodeMinisignSignature(encodedSignature) {
  const text = Buffer.from(encodedSignature.trim(), "base64").toString("utf8").trim();
  const lines = text.split(/\r?\n/);
  if (lines.length < 4) {
    throw new Error("Invalid minisign signature format: expected 4 lines.");
  }
  const raw = Buffer.from(lines[1].trim(), "base64");
  if (raw.length !== 74) {
    throw new Error(`Invalid minisign signature length: expected 74 bytes, got ${raw.length}.`);
  }
  const alg = raw.subarray(0, 2).toString("ascii");
  if (alg !== "ED" && alg !== "Ed") {
    throw new Error(`Unsupported minisign signature algorithm: '${alg}'.`);
  }
  const keyId = raw.subarray(2, 10);
  const sigBytes = raw.subarray(10, 74);
  const trustedCommentLine = lines[2];
  if (!trustedCommentLine.startsWith("trusted comment: ")) {
    throw new Error("Invalid minisign signature: missing 'trusted comment: ' line.");
  }
  const trustedComment = trustedCommentLine.slice("trusted comment: ".length);
  const globalSigBytes = Buffer.from(lines[3].trim(), "base64");
  if (globalSigBytes.length !== 64) {
    throw new Error(`Invalid global signature length: expected 64 bytes, got ${globalSigBytes.length}.`);
  }
  return { alg, keyId, sigBytes, trustedComment, globalSigBytes };
}

export function verifyMinisignSignature({ fileBytes, encodedPubKey, encodedSignature, expectedVersion = null }) {
  const { keyId: pubKeyId, publicKey } = decodeMinisignPubKey(encodedPubKey);
  const { alg, keyId: sigKeyId, sigBytes, trustedComment, globalSigBytes } =
    decodeMinisignSignature(encodedSignature);

  if (!pubKeyId.equals(sigKeyId)) {
    throw new Error(
      `Signature key ID (${sigKeyId.toString("hex")}) does not match configured public key ID (${pubKeyId.toString("hex")}).`
    );
  }

  const signedPayload =
    alg === "ED" ? createHash("blake2b512").update(fileBytes).digest() : fileBytes;

  if (!verify(null, signedPayload, publicKey, sigBytes)) {
    throw new Error("Updater file signature verification failed against tauri.conf.json pubkey.");
  }

  const globalPayload = Buffer.concat([sigBytes, Buffer.from(trustedComment, "utf8")]);
  if (!verify(null, globalPayload, publicKey, globalSigBytes)) {
    throw new Error("Updater trusted-comment global signature verification failed.");
  }

  if (expectedVersion) {
    const versionToken = `version:${expectedVersion}`;
    const fields = trustedComment.split("\t");
    if (!fields.includes(versionToken)) {
      throw new Error(
        `Signed trusted comment '${trustedComment}' does not bind expected version '${versionToken}'.`
      );
    }
  }

  return { trustedComment, algorithm: alg, keyId: pubKeyId.toString("hex") };
}

export function verifyReleaseManifestAndSignature({
  distDir,
  tauriConfPath,
  releaseTag,
  releaseVersion,
  repoSlug = process.env.GITHUB_REPOSITORY || DEFAULT_GITHUB_REPO,
  platformKey = "windows-x86_64",
  setupFileName,
}) {
  const tauriConf = JSON.parse(readFileSync(tauriConfPath, "utf8"));
  const pubkey = tauriConf?.plugins?.updater?.pubkey;
  if (typeof pubkey !== "string" || !pubkey.trim()) {
    throw new Error(`Missing plugins.updater.pubkey in ${tauriConfPath}.`);
  }

  const manifestPath = path.join(distDir, "latest.json");
  const sigPath = path.join(distDir, `${setupFileName}.sig`);
  const setupPath = path.join(distDir, setupFileName);
  const sumsPath = path.join(distDir, "SHA256SUMS.txt");

  for (const required of [manifestPath, sigPath, setupPath, sumsPath]) {
    if (!existsSync(required)) {
      throw new Error(`Expected release file missing: ${required}`);
    }
  }

  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  if (manifest.version !== releaseVersion) {
    throw new Error(`latest.json version mismatch: expected '${releaseVersion}', got '${manifest.version}'.`);
  }
  if (typeof manifest.notes !== "string" || !manifest.notes.trim()) {
    throw new Error("latest.json is missing non-empty release notes.");
  }

  const platform = manifest.platforms?.[platformKey];
  if (!platform?.signature || !platform?.url) {
    throw new Error(`latest.json is missing '${platformKey}' signature or url.`);
  }

  const expectedUrl = buildReleaseAssetUrl(releaseTag, setupFileName, repoSlug);
  if (platform.url !== expectedUrl) {
    throw new Error(`latest.json URL mismatch: expected '${expectedUrl}', got '${platform.url}'.`);
  }

  const sigFileContent = readFileSync(sigPath, "utf8").trim();
  if (platform.signature.trim() !== sigFileContent) {
    throw new Error("latest.json signature does not match the .sig file in dist-release/.");
  }

  const sumsContent = readFileSync(sumsPath, "utf8");
  if (/latest\.json|SHA256SUMS\.txt/.test(sumsContent)) {
    throw new Error("SHA256SUMS.txt must not include latest.json or itself.");
  }

  return verifyMinisignSignature({
    fileBytes: readFileSync(setupPath),
    encodedPubKey: pubkey,
    encodedSignature: sigFileContent,
    expectedVersion: releaseVersion,
  });
}

const CLI_VALUE_FLAGS = {
  "--dist": "distDir",
  "--tauri-conf": "tauriConfPath",
  "--tag": "releaseTag",
  "--version": "releaseVersion",
  "--setup": "setupFileName",
  "--platform": "platformKey",
};

function parseArgs(argv) {
  const rootDir = resolveRepoRoot(import.meta.url);
  const options = {
    distDir: path.join(rootDir, "dist-release"),
    tauriConfPath: path.join(rootDir, "src-tauri", "tauri.conf.json"),
    releaseTag: null,
    releaseVersion: null,
    setupFileName: null,
    platformKey: "windows-x86_64",
  };
  for (let i = 0; i < argv.length; i += 1) {
    const parsed = parseValueFlag(argv, i, CLI_VALUE_FLAGS);
    if (parsed) {
      options[parsed.key] = parsed.value;
      i = parsed.nextIndex;
      continue;
    }
    throw new Error(`Unknown option: ${argv[i]}`);
  }
  if (!options.releaseTag || !options.releaseVersion || !options.setupFileName) {
    throw new Error(
      "Usage: node scripts/verify-updater-signature.mjs --tag <tag> --version <ver> --setup <file> [--dist <dir>] [--tauri-conf <path>] [--platform <key>]"
    );
  }
  return options;
}

if (isMainEntrypoint(import.meta.url)) {
  const opts = parseArgs(process.argv.slice(2));
  const result = verifyReleaseManifestAndSignature(opts);
  console.log(
    `[verify-updater] Verified ${opts.setupFileName} (alg=${result.algorithm}, keyId=${result.keyId}, version=${opts.releaseVersion}).`
  );
}
