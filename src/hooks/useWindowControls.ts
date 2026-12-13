import { useCallback, useEffect, useRef, useState } from "react";
import { isTauriWindowAvailable, windowIpc } from "../services/ipc/window.ipc";

export interface WindowControlsState {
  isMaximized: boolean;
  minimizeWindow: () => void;
  toggleMaximizeWindow: () => void;
  closeWindow: () => void;
}

const RESIZE_MAXIMIZED_DEBOUNCE_MS = 120;

/**
 * Tracks native window maximize state (with debounced resize sync) and exposes
 * memoized window control actions over `windowIpc`.
 */
export function useWindowControls(): WindowControlsState {
  const [isMaximized, setIsMaximized] = useState(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    if (!isTauriWindowAvailable()) {
      return () => {
        mountedRef.current = false;
      };
    }

    let cancelled = false;
    let resizeTimer: number | undefined;

    const syncMaximized = async () => {
      const maximized = await windowIpc.isWindowMaximized();
      if (!cancelled) {
        setIsMaximized(maximized);
      }
    };

    const handleResize = () => {
      if (resizeTimer !== undefined) {
        window.clearTimeout(resizeTimer);
      }
      resizeTimer = window.setTimeout(() => {
        resizeTimer = undefined;
        void syncMaximized();
      }, RESIZE_MAXIMIZED_DEBOUNCE_MS);
    };

    void syncMaximized();
    window.addEventListener("resize", handleResize);

    return () => {
      mountedRef.current = false;
      cancelled = true;
      window.removeEventListener("resize", handleResize);
      if (resizeTimer !== undefined) {
        window.clearTimeout(resizeTimer);
      }
    };
  }, []);

  const minimizeWindow = useCallback(() => {
    void windowIpc.minimizeWindow().catch(() => {});
  }, []);

  const toggleMaximizeWindow = useCallback(() => {
    void windowIpc
      .toggleMaximizeWindow()
      .then(async () => {
        const maximized = await windowIpc.isWindowMaximized();
        if (mountedRef.current) {
          setIsMaximized(maximized);
        }
      })
      .catch(() => {});
  }, []);

  const closeWindow = useCallback(() => {
    void windowIpc.closeWindow().catch(() => {});
  }, []);

  return {
    isMaximized,
    minimizeWindow,
    toggleMaximizeWindow,
    closeWindow,
  };
}
