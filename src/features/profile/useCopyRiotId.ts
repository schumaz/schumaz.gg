import { useCallback, useEffect, useRef, useState } from "react";

const COPIED_FEEDBACK_RESET_MS = 1800;

/** Copies a Riot ID string to the clipboard and exposes transient feedback state. */
export function useCopyRiotId(riotId: string) {
  const [copied, setCopied] = useState(false);
  const isMountedRef = useRef(true);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearCopyTimer = useCallback(() => {
    if (copyTimerRef.current !== null) {
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      clearCopyTimer();
    };
  }, [clearCopyTimer]);

  useEffect(() => {
    clearCopyTimer();
    setCopied(false);
  }, [riotId, clearCopyTimer]);

  const handleCopyRiotId = useCallback(async () => {
    if (!riotId || !navigator.clipboard?.writeText) return;
    try {
      await navigator.clipboard.writeText(riotId);
      if (!isMountedRef.current) return;
      clearCopyTimer();
      setCopied(true);
      copyTimerRef.current = setTimeout(() => {
        if (isMountedRef.current) {
          setCopied(false);
        }
        copyTimerRef.current = null;
      }, COPIED_FEEDBACK_RESET_MS);
    } catch {
      // Clipboard writes may be rejected in restricted WebView environments.
    }
  }, [riotId, clearCopyTimer]);

  return { copied, handleCopyRiotId };
}
