import { useCallback, useRef, useState } from "react";
import type { HardwareAccelerationStatus } from "../../types";
import { settingsIpc, windowIpc } from "../../services/ipc";

export function useHardwareAcceleration() {
  const [hardwareAcceleration, setHardwareAcceleration] = useState<boolean>(true);
  const [gpuRestartRequired, setGpuRestartRequired] = useState<boolean>(false);
  const gpuActiveAtStartupRef = useRef<boolean>(true);
  const gpuSeqRef = useRef<number>(0);

  const getGpuSeq = useCallback(() => gpuSeqRef.current, []);

  const invalidateGpuSeq = useCallback(() => {
    gpuSeqRef.current += 1;
  }, []);

  const hydrateFromIni = useCallback((enabled: boolean, expectedSeq: number) => {
    if (gpuSeqRef.current === expectedSeq) {
      setHardwareAcceleration(enabled);
    }
  }, []);

  const applyGpuStatus = useCallback(
    (status: HardwareAccelerationStatus | null | undefined, expectedSeq: number) => {
      if (gpuSeqRef.current !== expectedSeq || !status || typeof status.enabled !== "boolean") {
        return;
      }
      gpuActiveAtStartupRef.current = status.active_at_startup;
      setHardwareAcceleration(status.enabled);
      setGpuRestartRequired(status.enabled !== status.active_at_startup);
    },
    []
  );

  const updateHardwareAcceleration = useCallback(
    (enabled: boolean) => {
      const seq = ++gpuSeqRef.current;
      setHardwareAcceleration(enabled);
      setGpuRestartRequired(enabled !== gpuActiveAtStartupRef.current);
      settingsIpc
        .setHardwareAcceleration(enabled)
        .then((status) => applyGpuStatus(status, seq))
        .catch(() => {});
    },
    [applyGpuStatus]
  );

  const restartApp = useCallback(() => {
    windowIpc.restartApp().catch(() => {});
  }, []);

  return {
    hardwareAcceleration,
    gpuRestartRequired,
    getGpuSeq,
    invalidateGpuSeq,
    hydrateFromIni,
    applyGpuStatus,
    updateHardwareAcceleration,
    restartApp,
  };
}
