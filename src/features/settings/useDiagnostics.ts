import { useCallback, useEffect, useRef, useState } from "react";
import type { DiagnosticSummary, LocalCacheInfo } from "../../types";
import { assetsIpc, diagnosticsIpc } from "../../services/ipc";
import { formatCacheBytes } from "./SettingsCacheSubsection";

export type DiagnosticsFeedbackStatus = "idle" | "copied" | "copy-error" | "folder-error";
export type ActiveGpuMode = "full" | "low-overhead" | "zero-gpu";

export const DIAGNOSTICS_SNAPSHOT_TTL_MS = 10_000;
const COPIED_FEEDBACK_RESET_MS = 3000;

export function resolveActiveGpuMode(
  gpuActive: boolean | null | undefined,
  hardwareAccelerationFallback = true
): ActiveGpuMode {
  const effectiveGpuActive = gpuActive ?? hardwareAccelerationFallback;
  if (
    typeof document !== "undefined" &&
    document.documentElement.classList.contains("app-minimized")
  ) {
    return "zero-gpu";
  }
  if (!effectiveGpuActive) {
    return "zero-gpu";
  }
  if (
    typeof document !== "undefined" &&
    (document.documentElement.classList.contains("app-unfocused") ||
      document.documentElement.classList.contains("gpu-effects-disabled"))
  ) {
    return "low-overhead";
  }
  return "full";
}

export function formatGpuModeLabel(mode: ActiveGpuMode): string {
  if (mode === "zero-gpu") return "Zero-GPU";
  if (mode === "low-overhead") return "Low-Overhead";
  return "Full";
}

export function buildDiagnosticCopyText(params: {
  summary: DiagnosticSummary;
  gpuMode: ActiveGpuMode;
  cacheInfo: LocalCacheInfo | null;
  snapshotMs: number;
}): string {
  const baseText = params.summary.formattedText.trim();
  const hitRate = params.summary.cacheMetrics?.hitRatePercent;
  const hitRateStr = typeof hitRate === "number" ? `${hitRate}%` : "n/a";
  const localSpaceStr = params.cacheInfo
    ? `${formatCacheBytes(params.cacheInfo.totalBytes)} (${params.cacheInfo.fileCount} files)`
    : "unavailable";
  const safeMs = Math.max(0, Math.round(params.snapshotMs));
  return `${baseText}\nUI Snapshot: gpu_mode=${formatGpuModeLabel(params.gpuMode)} cache_hit_rate=${hitRateStr} local_space=${localSpaceStr} snapshot_ms=${safeMs}`;
}

export interface UseDiagnosticsOptions {
  cacheInfo?: LocalCacheInfo | null;
  hardwareAcceleration?: boolean;
}

export function useDiagnostics(isActive = true, options: UseDiagnosticsOptions = {}) {
  const { cacheInfo = null, hardwareAcceleration = true } = options;
  const [copying, setCopying] = useState(false);
  const [openingFolder, setOpeningFolder] = useState(false);
  const [status, setStatus] = useState<DiagnosticsFeedbackStatus>("idle");
  const [summary, setSummary] = useState<DiagnosticSummary | null>(null);
  const [snapshotMs, setSnapshotMs] = useState<number | null>(null);
  const [healthLoading, setHealthLoading] = useState(false);
  const isMountedRef = useRef(true);
  const resetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fetchSeqRef = useRef(0);
  const lastFetchedAtRef = useRef(0);
  const cacheInfoRef = useRef<LocalCacheInfo | null>(cacheInfo);
  const hwAccelRef = useRef(hardwareAcceleration);

  cacheInfoRef.current = cacheInfo;
  hwAccelRef.current = hardwareAcceleration;

  const clearResetTimer = useCallback(() => {
    if (resetTimerRef.current !== null) {
      clearTimeout(resetTimerRef.current);
      resetTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      fetchSeqRef.current += 1;
      clearResetTimer();
    };
  }, [clearResetTimer]);

  const refreshSnapshot = useCallback(async () => {
    if (!assetsIpc.isTauriRuntime()) return;
    const seq = ++fetchSeqRef.current;
    setHealthLoading(true);
    const startedAt = performance.now();
    try {
      const next = await diagnosticsIpc.getDiagnosticSummary();
      const elapsed = Math.max(0, Math.round(performance.now() - startedAt));
      if (!isMountedRef.current || fetchSeqRef.current !== seq) return;
      if (next && typeof next === "object") {
        lastFetchedAtRef.current = Date.now();
        setSummary(next);
        setSnapshotMs(elapsed);
      }
    } catch {
      // Keep health pills graceful without surfacing noise when snapshot read fails.
    } finally {
      if (isMountedRef.current && fetchSeqRef.current === seq) {
        setHealthLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!isActive) {
      clearResetTimer();
      setStatus("idle");
      return;
    }
    const isFresh =
      lastFetchedAtRef.current > 0 &&
      Date.now() - lastFetchedAtRef.current < DIAGNOSTICS_SNAPSHOT_TTL_MS;
    if (!isFresh) {
      void refreshSnapshot();
    }
  }, [isActive, clearResetTimer, refreshSnapshot]);

  const copySummary = useCallback(async () => {
    if (copying) return;
    clearResetTimer();
    setCopying(true);
    setStatus("idle");
    const seq = ++fetchSeqRef.current;
    const startedAt = performance.now();
    try {
      const next = await diagnosticsIpc.getDiagnosticSummary();
      const elapsed = Math.max(0, Math.round(performance.now() - startedAt));
      const rawText = next?.formattedText?.trim();
      if (!rawText || !navigator.clipboard?.writeText) {
        throw new Error("Clipboard unavailable");
      }
      const gpuMode = resolveActiveGpuMode(next.gpuActive, hwAccelRef.current);
      const text = buildDiagnosticCopyText({
        summary: next,
        gpuMode,
        cacheInfo: cacheInfoRef.current,
        snapshotMs: elapsed,
      });
      await navigator.clipboard.writeText(text);
      if (!isMountedRef.current) return;
      if (fetchSeqRef.current === seq) {
        lastFetchedAtRef.current = Date.now();
        setSummary(next);
        setSnapshotMs(elapsed);
      }
      setStatus("copied");
      resetTimerRef.current = setTimeout(() => {
        if (isMountedRef.current) {
          setStatus("idle");
        }
        resetTimerRef.current = null;
      }, COPIED_FEEDBACK_RESET_MS);
    } catch {
      if (isMountedRef.current) {
        setStatus("copy-error");
      }
    } finally {
      if (isMountedRef.current) {
        setCopying(false);
      }
    }
  }, [copying, clearResetTimer]);

  const openLogsFolder = useCallback(async () => {
    if (openingFolder) return;
    clearResetTimer();
    setOpeningFolder(true);
    setStatus((prev) => (prev === "folder-error" ? "idle" : prev));
    try {
      await diagnosticsIpc.openLogsFolder();
    } catch {
      if (isMountedRef.current) {
        setStatus("folder-error");
      }
    } finally {
      if (isMountedRef.current) {
        setOpeningFolder(false);
      }
    }
  }, [openingFolder, clearResetTimer]);

  const activeGpuMode: ActiveGpuMode | null = summary
    ? resolveActiveGpuMode(summary.gpuActive, hardwareAcceleration)
    : null;

  return {
    copying,
    openingFolder,
    status,
    summary,
    activeGpuMode,
    snapshotMs,
    healthLoading,
    copySummary,
    openLogsFolder,
  };
}
