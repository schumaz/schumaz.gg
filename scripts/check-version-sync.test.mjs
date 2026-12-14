import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  checkVersionSync,
  extractCargoPackageVersion,
  parseArgs,
} from "./check-version-sync.mjs";

const tempDirs = [];

function createTempWorkspace(versions) {
  const dir = mkdtempSync(path.join(tmpdir(), "schumazgg-version-sync-"));
  tempDirs.push(dir);

  mkdirSync(path.join(dir, "src-tauri", "crates", "schumaz-models"), { recursive: true });
  mkdirSync(path.join(dir, "src-tauri", "crates", "schumaz-domain"), { recursive: true });

  writeFileSync(
    path.join(dir, "package.json"),
    JSON.stringify({ name: "schumazgg", version: versions.pkg }, null, 2),
    "utf8"
  );
  writeFileSync(
    path.join(dir, "src-tauri", "tauri.conf.json"),
    JSON.stringify({ productName: "schumaz.gg", version: versions.tauri }, null, 2),
    "utf8"
  );
  writeFileSync(
    path.join(dir, "src-tauri", "Cargo.toml"),
    `[package]\nname = "schumazgg"\nversion = "${versions.rootCargo}"\n`,
    "utf8"
  );
  writeFileSync(
    path.join(dir, "src-tauri", "crates", "schumaz-models", "Cargo.toml"),
    `[package]\nname = "schumaz-models"\nversion = "${versions.modelsCargo}"\n`,
    "utf8"
  );
  writeFileSync(
    path.join(dir, "src-tauri", "crates", "schumaz-domain", "Cargo.toml"),
    `[package]\nname = "schumaz-domain"\nversion = "${versions.domainCargo}"\n`,
    "utf8"
  );

  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop(), { recursive: true, force: true });
  }
});

describe("check-version-sync", () => {
  it("extracts version strictly from [package] section in Cargo.toml", () => {
    const toml = [
      "[workspace]",
      'version = "9.9.9"',
      "[package]",
      'name = "schumazgg"',
      'version = "0.7.0"',
      "[dependencies]",
      'serde = { version = "1" }',
    ].join("\n");

    expect(extractCargoPackageVersion(toml)).toBe("0.7.0");
  });

  it("succeeds when all manifests and optional release tag match", () => {
    const dir = createTempWorkspace({
      pkg: "0.7.0",
      tauri: "0.7.0",
      rootCargo: "0.7.0",
      modelsCargo: "0.7.0",
      domainCargo: "0.7.0",
    });

    const result = checkVersionSync({ rootDir: dir, expectedTag: "v0.7.0" });
    expect(result.version).toBe("0.7.0");
    expect(result.tag).toBe("v0.7.0");
    expect(result.entries).toHaveLength(5);
  });

  it("fails when any workspace manifest diverges or tag mismatches", () => {
    const mismatched = createTempWorkspace({
      pkg: "0.7.0",
      tauri: "0.7.0",
      rootCargo: "0.7.0",
      modelsCargo: "0.6.0",
      domainCargo: "0.7.0",
    });

    expect(() => checkVersionSync({ rootDir: mismatched })).toThrow(/Manifest version mismatch/);

    const synced = createTempWorkspace({
      pkg: "0.7.0",
      tauri: "0.7.0",
      rootCargo: "0.7.0",
      modelsCargo: "0.7.0",
      domainCargo: "0.7.0",
    });

    expect(() => checkVersionSync({ rootDir: synced, expectedTag: "v0.8.0" })).toThrow(
      /does not match manifest version/
    );
  });

  it("parses --tag flag and rejects unknown CLI flags", () => {
    expect(parseArgs([])).toEqual({ tag: null });
    expect(parseArgs(["--tag", "v0.7.0"])).toEqual({ tag: "v0.7.0" });
    expect(() => parseArgs(["--unknown"])).toThrow(/Unknown option/);
  });
});
