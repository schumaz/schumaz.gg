import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { useAppUpdater } from "../hooks/useAppUpdater";
import {
  performUpdateCheck,
  runBackgroundDownload,
  type UpdaterActions,
  type UpdaterRefs,
} from "../hooks/appUpdaterHelpers";
import {
  lcuIpc,
  updaterIpc,
  type AppDistributionInfo,
  type UpdateProbeResult,
  type UpdaterUpdateHandle,
} from "../services/ipc";

const RELEASES_URL = "https://github.com/schumaz/schumaz.gg/releases/latest";

function makeDistInfo(overrides?: Partial<AppDistributionInfo>): AppDistributionInfo {
  return {
    isPortable: false,
    currentVersion: "0.1.0",
    releasesUrl: RELEASES_URL,
    lastCheckEpochSecs: null,
    checkCooldownSecs: 86400,
    ...overrides,
  };
}

function makeProbe(overrides?: Partial<UpdateProbeResult>): UpdateProbeResult {
  return {
    status: "update-available",
    latestVersion: "0.2.0",
    releasesUrl: RELEASES_URL,
    isPortable: false,
    lastCheckEpochSecs: null,
    ...overrides,
  };
}

function createMockUpdateHandle(version = "0.2.0"): UpdaterUpdateHandle {
  return {
    version,
    currentVersion: "0.1.0",
    download: vi.fn().mockResolvedValue(undefined),
    install: vi.fn().mockResolvedValue(undefined),
    close: vi.fn().mockResolvedValue(undefined),
  };
}

function createRefs(handle: UpdaterUpdateHandle | null): UpdaterRefs {
  return {
    activeUpdateRef: { current: handle },
    dismissedVersionRef: { current: null },
    distributionInfoRef: { current: makeDistInfo() },
    isPortableRef: { current: false },
    downloadStartedRef: { current: false },
    isMountedRef: { current: true },
    blockedRef: { current: false },
    checkSeqRef: { current: 1 },
  };
}

function createActions(): UpdaterActions {
  return {
    closeActiveUpdate: vi.fn().mockResolvedValue(undefined),
    setUpdateState: vi.fn(),
    setDistributionInfo: vi.fn(),
    setLastCheckResult: vi.fn(),
    setLastCheckEpochSecs: vi.fn(),
  };
}

describe("useAppUpdater — downloadStartedRef & silent vs manual errors", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(lcuIpc, "getGameflowPhase").mockResolvedValue("Lobby");
    vi.spyOn(updaterIpc, "recordUpdateCheckCompleted").mockResolvedValue(1_760_000_500);
  });

  it("sets downloadStartedRef before awaiting getGameflowPhase to prevent duplicate downloads", async () => {
    let resolvePhase!: (phase: string) => void;
    vi.spyOn(lcuIpc, "getGameflowPhase").mockImplementation(
      () =>
        new Promise<string>((resolve) => {
          resolvePhase = resolve;
        })
    );

    const handle = createMockUpdateHandle("0.2.0");
    const refs = createRefs(handle);
    const actions = createActions();

    const first = runBackgroundDownload(handle, 1, refs, actions);
    expect(refs.downloadStartedRef.current).toBe(true);

    // Concurrent call while getGameflowPhase is still pending must bail immediately
    const second = runBackgroundDownload(handle, 1, refs, actions);
    resolvePhase("Lobby");
    await Promise.all([first, second]);

    expect(handle.download).toHaveBeenCalledTimes(1);
    expect(actions.setUpdateState).toHaveBeenLastCalledWith({ status: "ready", version: "0.2.0" });
  });

  it("resets downloadStartedRef when deferred by live phase so download can start later", async () => {
    const phaseSpy = vi
      .spyOn(lcuIpc, "getGameflowPhase")
      .mockResolvedValueOnce("ChampSelect")
      .mockResolvedValueOnce("Lobby");

    const handle = createMockUpdateHandle("0.2.0");
    const refs = createRefs(handle);
    const actions = createActions();

    await runBackgroundDownload(handle, 1, refs, actions);
    expect(refs.downloadStartedRef.current).toBe(false);
    expect(actions.setUpdateState).toHaveBeenLastCalledWith({
      status: "deferred",
      version: "0.2.0",
    });
    expect(handle.download).not.toHaveBeenCalled();

    await runBackgroundDownload(handle, 1, refs, actions);
    expect(phaseSpy).toHaveBeenCalledTimes(2);
    expect(handle.download).toHaveBeenCalledTimes(1);
    expect(actions.setUpdateState).toHaveBeenLastCalledWith({ status: "ready", version: "0.2.0" });
  });

  it("resets downloadStartedRef on abort only if handle is still active", async () => {
    let resolvePhase!: (phase: string) => void;
    vi.spyOn(lcuIpc, "getGameflowPhase").mockImplementation(
      () =>
        new Promise<string>((resolve) => {
          resolvePhase = resolve;
        })
    );

    const handle = createMockUpdateHandle("0.2.0");
    const refs = createRefs(handle);
    const actions = createActions();

    const pending = runBackgroundDownload(handle, 1, refs, actions);
    expect(refs.downloadStartedRef.current).toBe(true);

    // Abort via checkSeq mismatch while handle is still active -> resets flag
    refs.checkSeqRef.current = 2;
    resolvePhase("Lobby");
    await pending;

    expect(refs.downloadStartedRef.current).toBe(false);
    expect(handle.download).not.toHaveBeenCalled();
  });

  it("keeps lastCheckResult idle on automatic probe/check errors and sets error on manual checks", async () => {
    vi.spyOn(updaterIpc, "getDistributionInfo").mockResolvedValue(makeDistInfo());
    const probeSpy = vi
      .spyOn(updaterIpc, "probeForUpdate")
      .mockResolvedValueOnce(makeProbe({ status: "error", latestVersion: null }))
      .mockResolvedValueOnce(makeProbe({ status: "error", latestVersion: null }))
      .mockResolvedValueOnce(makeProbe({ status: "update-available", latestVersion: "0.2.0" }));
    vi.spyOn(updaterIpc, "checkForUpdate").mockRejectedValueOnce(new Error("network offline"));

    const { result } = renderHook(() =>
      useAppUpdater({
        enabled: true,
        lcuInitialChecked: true,
        gameflowPhase: "Lobby",
        isInChampSelect: false,
      })
    );

    await waitFor(() => {
      expect(probeSpy).toHaveBeenCalledTimes(1);
    });
    expect(result.current.lastCheckResult).toBe("idle");

    await act(async () => {
      await result.current.checkForUpdates({ manual: true });
    });
    expect(result.current.lastCheckResult).toBe("error");

    await act(async () => {
      await result.current.checkForUpdates({ manual: true });
    });
    expect(result.current.lastCheckResult).toBe("error");
    expect(result.current.updateState).toEqual({ status: "idle" });
  });

  it("reuses cached distributionInfoRef on automatic checks and refetches on manual checks", async () => {
    const distSpy = vi.spyOn(updaterIpc, "getDistributionInfo").mockResolvedValue(makeDistInfo({ currentVersion: "0.9.0" }));
    vi.spyOn(updaterIpc, "probeForUpdate").mockResolvedValue(makeProbe({ status: "up-to-date", latestVersion: null }));
    const refs = createRefs(null);
    const actions = createActions();

    await performUpdateCheck(false, 1, refs, actions);
    expect(distSpy).not.toHaveBeenCalled();

    await performUpdateCheck(true, 1, refs, actions);
    expect(distSpy).toHaveBeenCalledTimes(1);
  });
});
