import { useCallback, useEffect, useRef, useState } from "react";
import type { AutostartStatus } from "../../types";
import { assetsIpc, settingsIpc } from "../../services/ipc";

function isValidAutostartStatus(value: unknown): value is AutostartStatus {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.enabled === "boolean" &&
    typeof candidate.supported === "boolean" &&
    typeof candidate.isPortable === "boolean"
  );
}

/**
 * Lazily queries and updates Windows autostart state only while SettingsTab is active.
 */
export function useAutostart(enabled: boolean) {
  const [status, setStatus] = useState<AutostartStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [error, setError] = useState(false);
  const isMountedRef = useRef(true);
  const opSeqRef = useRef(0);
  const updateSeqRef = useRef(0);
  const updatingRef = useRef(false);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      opSeqRef.current += 1;
      updateSeqRef.current += 1;
      updatingRef.current = false;
    };
  }, []);

  const refresh = useCallback(async () => {
    if (!assetsIpc.isTauriRuntime()) return;
    const seq = ++opSeqRef.current;
    setLoading(true);
    setError(false);
    try {
      const next = await settingsIpc.getAutostartStatus();
      if (!isMountedRef.current || opSeqRef.current !== seq) return;
      if (isValidAutostartStatus(next)) {
        setStatus(next);
      }
    } catch {
      if (isMountedRef.current && opSeqRef.current === seq) {
        setError(true);
      }
    } finally {
      if (isMountedRef.current && opSeqRef.current === seq) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    void refresh();
  }, [enabled, refresh]);

  const setAutostartEnabled = useCallback(
    async (nextEnabled: boolean) => {
      if (updatingRef.current || status?.isPortable || status?.supported === false) return;
      updatingRef.current = true;
      const seq = ++opSeqRef.current;
      const updateSeq = ++updateSeqRef.current;
      setLoading(false);
      setUpdating(true);
      setError(false);
      try {
        const updated = await settingsIpc.setAutostartEnabled(nextEnabled);
        if (!isMountedRef.current || opSeqRef.current !== seq) return;
        if (isValidAutostartStatus(updated)) {
          setStatus(updated);
        }
      } catch {
        if (isMountedRef.current && opSeqRef.current === seq) {
          setError(true);
        }
      } finally {
        if (updateSeqRef.current === updateSeq) {
          updatingRef.current = false;
          if (isMountedRef.current) {
            setUpdating(false);
          }
        }
      }
    },
    [status?.isPortable, status?.supported]
  );

  return {
    status,
    loading,
    updating,
    error,
    refresh,
    setAutostartEnabled,
  };
}
