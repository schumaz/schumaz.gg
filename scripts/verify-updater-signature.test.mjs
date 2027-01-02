import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildReleaseAssetUrl } from "./release-artifacts.mjs";
import {
  verifyMinisignSignature,
  verifyReleaseManifestAndSignature,
} from "./verify-updater-signature.mjs";

const tempDirs = [];

function createTempDir() {
  const dir = mkdtempSync(path.join(tmpdir(), "schumazgg-sig-test-"));
  tempDirs.push(dir);
  return dir;
}

function generateAndSign(dir, version = "0.9.0") {
  const tauriCli = path.resolve("node_modules/@tauri-apps/cli/tauri.js");
  const keyPath = path.join(dir, "test.key");
  const setupName = `schumaz.gg_${version}_x64-setup.exe`;
  const setupPath = path.join(dir, setupName);

  execFileSync(process.execPath, [tauriCli, "signer", "generate", "--ci", "-w", keyPath, "--force"], {
    stdio: "pipe",
  });
  writeFileSync(setupPath, "release-installer-payload", "utf8");
  execFileSync(
    process.execPath,
    [tauriCli, "signer", "sign", "-f", keyPath, "--app-version", version, setupPath],
    { stdio: "pipe" }
  );

  return {
    setupName,
    setupPath,
    pubkey: readFileSync(`${keyPath}.pub`, "utf8").trim(),
    sig: readFileSync(`${setupPath}.sig`, "utf8").trim(),
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop(), { recursive: true, force: true });
  }
});

describe("verify-updater-signature", () => {
  it("verifies a real Tauri minisign signature, trusted version, and latest.json", () => {
    const dir = createTempDir();
    const { setupName, pubkey, sig } = generateAndSign(dir, "0.9.0");
    const tauriConfPath = path.join(dir, "tauri.conf.json");

    writeFileSync(
      tauriConfPath,
      JSON.stringify({ plugins: { updater: { pubkey } } }),
      "utf8"
    );
    writeFileSync(
      path.join(dir, "latest.json"),
      JSON.stringify({
        version: "0.9.0",
        notes: "Release v0.9.0",
        platforms: {
          "windows-x86_64": {
            signature: sig,
            url: buildReleaseAssetUrl("v0.9.0", setupName, "schumaz/schumaz.gg"),
          },
        },
      }),
      "utf8"
    );
    writeFileSync(path.join(dir, "SHA256SUMS.txt"), `deadbeef  ${setupName}\n`, "utf8");

    const result = verifyReleaseManifestAndSignature({
      distDir: dir,
      tauriConfPath,
      releaseTag: "v0.9.0",
      releaseVersion: "0.9.0",
      repoSlug: "schumaz/schumaz.gg",
      setupFileName: setupName,
    });

    expect(result.algorithm).toBe("ED");
    expect(result.trustedComment).toContain("version:0.9.0");
  });

  it("rejects tampered installer bytes and wrong expected version", () => {
    const dir = createTempDir();
    const { pubkey, sig } = generateAndSign(dir, "0.9.0");

    expect(() =>
      verifyMinisignSignature({
        fileBytes: Buffer.from("tampered-payload", "utf8"),
        encodedPubKey: pubkey,
        encodedSignature: sig,
        expectedVersion: "0.9.0",
      })
    ).toThrow("Updater file signature verification failed");

    expect(() =>
      verifyMinisignSignature({
        fileBytes: Buffer.from("release-installer-payload", "utf8"),
        encodedPubKey: pubkey,
        encodedSignature: sig,
        expectedVersion: "0.9.1",
      })
    ).toThrow("does not bind expected version 'version:0.9.1'");
  });

  it("rejects mismatched public key and wrong URL in latest.json", () => {
    const dirA = createTempDir();
    const dirB = createTempDir();
    const { setupName, sig } = generateAndSign(dirA, "0.9.0");
    const { pubkey: wrongPubkey } = generateAndSign(dirB, "0.9.0");
    const tauriConfPath = path.join(dirA, "tauri.conf.json");

    writeFileSync(
      tauriConfPath,
      JSON.stringify({ plugins: { updater: { pubkey: wrongPubkey } } }),
      "utf8"
    );
    writeFileSync(
      path.join(dirA, "latest.json"),
      JSON.stringify({
        version: "0.9.0",
        notes: "Release v0.9.0",
        platforms: {
          "windows-x86_64": {
            signature: sig,
            url: buildReleaseAssetUrl("v0.9.0", setupName, "schumaz/schumaz.gg"),
          },
        },
      }),
      "utf8"
    );
    writeFileSync(path.join(dirA, "SHA256SUMS.txt"), `deadbeef  ${setupName}\n`, "utf8");

    expect(() =>
      verifyReleaseManifestAndSignature({
        distDir: dirA,
        tauriConfPath,
        releaseTag: "v0.9.0",
        releaseVersion: "0.9.0",
        repoSlug: "schumaz/schumaz.gg",
        setupFileName: setupName,
      })
    ).toThrow("does not match configured public key ID");
  });

  it("rejects mismatched release URL in latest.json", () => {
    const dir = createTempDir();
    const { setupName, pubkey, sig } = generateAndSign(dir, "0.9.0");
    const tauriConfPath = path.join(dir, "tauri.conf.json");

    writeFileSync(
      tauriConfPath,
      JSON.stringify({ plugins: { updater: { pubkey } } }),
      "utf8"
    );
    writeFileSync(
      path.join(dir, "latest.json"),
      JSON.stringify({
        version: "0.9.0",
        notes: "Release v0.9.0",
        platforms: {
          "windows-x86_64": {
            signature: sig,
            url: buildReleaseAssetUrl("v0.8.0", setupName, "schumaz/schumaz.gg"),
          },
        },
      }),
      "utf8"
    );
    writeFileSync(path.join(dir, "SHA256SUMS.txt"), `deadbeef  ${setupName}\n`, "utf8");

    expect(() =>
      verifyReleaseManifestAndSignature({
        distDir: dir,
        tauriConfPath,
        releaseTag: "v0.9.0",
        releaseVersion: "0.9.0",
        repoSlug: "schumaz/schumaz.gg",
        setupFileName: setupName,
      })
    ).toThrow("latest.json URL mismatch");
  });
});
