import { afterEach, describe, expect, it, vi } from "vitest";
import { assetsIpc } from "../../services/ipc/assets.ipc";
import { clearAssetUrlCache, resolveCachedAssetUrl } from "../assets";

describe("assets.ts — FIFO URL cache eviction & base64url helper", () => {
  afterEach(() => {
    clearAssetUrlCache();
    delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
    vi.restoreAllMocks();
  });

  it("evicts only the oldest cached URL (FIFO) once cache exceeds 2048 entries", () => {
    (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
    const convertSpy = vi
      .spyOn(assetsIpc, "convertAssetFileSrc")
      .mockImplementation((segment, protocol) => `${protocol}://localhost/${segment}`);

    const url = (i: number) => `https://ddragon.leagueoflegends.com/cdn/15.1.1/img/item/${i}.png`;

    for (let i = 0; i < 2048; i += 1) {
      resolveCachedAssetUrl(url(i));
    }
    expect(convertSpy).toHaveBeenCalledTimes(2048);

    // Adding the 2049th entry evicts only index 0, keeping index 1..2047 cached.
    resolveCachedAssetUrl(url(2048));
    expect(convertSpy).toHaveBeenCalledTimes(2049);

    resolveCachedAssetUrl(url(1));
    expect(convertSpy).toHaveBeenCalledTimes(2049);

    resolveCachedAssetUrl(url(0));
    expect(convertSpy).toHaveBeenCalledTimes(2050);
  });
});
