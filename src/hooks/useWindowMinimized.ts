import { useCallback, useEffect, useRef, useState } from "react";
import { isInGamePhase } from "../features/champ-select/lcuBuildActions";
import { windowIpc, type UnlistenFn } from "../services/ipc";

export type WindowGraphicsMode = "focused" | "unfocused" | "zero-gpu";

export interface WindowGraphicsState {
  isMinimizedOrHidden: boolean;
  isInGame: boolean;
  isZeroGpu: boolean;
  shellClassName: "" | "app-minimized";
}

function getDocumentHidden(): boolean {
  if (typeof document === "undefined") return false;
  return document.visibilityState === "hidden";
}

function getWindowUnfocused(): boolean {
  if (typeof document === "undefined") return false;
  if (typeof document.hasFocus === "function") {
    return !document.hasFocus();
  }
  return false;
}

export function resolveWindowGraphicsMode(input: {
  isDocumentHidden: boolean;
  isWindowMinimized: boolean;
  isWindowUnfocused: boolean;
  gameflowPhase?: string;
}): WindowGraphicsMode {
  if (
    input.isDocumentHidden ||
    input.isWindowMinimized ||
    isInGamePhase(input.gameflowPhase ?? "")
  ) {
    return "zero-gpu";
  }
  if (input.isWindowUnfocused) {
    return "unfocused";
  }
  return "focused";
}

export function useWindowGraphicsMode(gameflowPhase = ""): WindowGraphicsState {
  const [isDocumentHidden, setIsDocumentHidden] = useState<boolean>(getDocumentHidden);
  const [isWindowMinimized, setIsWindowMinimized] = useState<boolean>(false);

  const isMinimizedOrHidden = isDocumentHidden || isWindowMinimized;
  const isInGame = isInGamePhase(gameflowPhase);
  const isZeroGpu = isMinimizedOrHidden || isInGame;

  // Track focus imperatively so Alt-Tab toggles `.app-unfocused` directly on
  // `document.documentElement` without triggering a root React re-render.
  const isWindowUnfocusedRef = useRef<boolean>(false);
  const isZeroGpuRef = useRef<boolean>(isZeroGpu);
  isZeroGpuRef.current = isZeroGpu;

  const syncUnfocusedClass = useCallback(() => {
    if (typeof document === "undefined") return;
    document.documentElement.classList.toggle(
      "app-unfocused",
      !isZeroGpuRef.current && isWindowUnfocusedRef.current
    );
  }, []);

  useEffect(() => {
    if (typeof document === "undefined") return;

    const handleVisibilityChange = () => {
      setIsDocumentHidden(getDocumentHidden());
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;

    let active = true;
    let receivedFocusEvent = false;
    let unlistenFocus: UnlistenFn | undefined;

    isWindowUnfocusedRef.current = getWindowUnfocused();
    syncUnfocusedClass();

    const handleBlur = () => {
      receivedFocusEvent = true;
      isWindowUnfocusedRef.current = true;
      syncUnfocusedClass();
    };

    const handleFocus = () => {
      receivedFocusEvent = true;
      isWindowUnfocusedRef.current = false;
      syncUnfocusedClass();
    };

    window.addEventListener("blur", handleBlur);
    window.addEventListener("focus", handleFocus);

    windowIpc
      .isWindowFocused()
      .then((focused) => {
        if (active && !receivedFocusEvent && focused !== null) {
          isWindowUnfocusedRef.current = !focused;
          syncUnfocusedClass();
        }
      })
      .catch(() => {});

    windowIpc
      .onWindowFocusChanged((focused) => {
        receivedFocusEvent = true;
        if (active) {
          isWindowUnfocusedRef.current = !focused;
          syncUnfocusedClass();
        }
      })
      .then((fn) => {
        if (active) {
          unlistenFocus = fn;
        } else {
          fn();
        }
      })
      .catch(() => {});

    return () => {
      active = false;
      window.removeEventListener("blur", handleBlur);
      window.removeEventListener("focus", handleFocus);
      if (unlistenFocus) {
        unlistenFocus();
      }
      if (typeof document !== "undefined") {
        document.documentElement.classList.remove("app-unfocused");
      }
    };
  }, [syncUnfocusedClass]);

  useEffect(() => {
    if (typeof document === "undefined") return;
    const rootEl = document.documentElement;
    rootEl.classList.toggle("app-minimized", isZeroGpu);
    syncUnfocusedClass();
    return () => {
      rootEl.classList.remove("app-minimized");
    };
  }, [isZeroGpu, syncUnfocusedClass]);

  useEffect(() => {
    let active = true;
    let receivedMinimizedEvent = false;
    let unlisten: UnlistenFn | undefined;

    windowIpc
      .isWindowMinimized()
      .then((minimized) => {
        if (active && !receivedMinimizedEvent && minimized !== null) {
          setIsWindowMinimized(Boolean(minimized));
        }
      })
      .catch(() => {});

    windowIpc
      .onWindowMinimizedChanged((minimized) => {
        receivedMinimizedEvent = true;
        if (active) {
          setIsWindowMinimized(Boolean(minimized));
        }
      })
      .then((fn) => {
        if (active) {
          unlisten = fn;
        } else {
          fn();
        }
      })
      .catch(() => {
        // Non-Tauri environments (e.g. Vitest / browser) safely fall back to visibilitychange & blur/focus
      });

    return () => {
      active = false;
      if (unlisten) {
        unlisten();
      }
    };
  }, []);

  return {
    isMinimizedOrHidden,
    isInGame,
    isZeroGpu,
    shellClassName: isZeroGpu ? "app-minimized" : "",
  };
}

export function useWindowMinimized(gameflowPhase = ""): boolean {
  return useWindowGraphicsMode(gameflowPhase).isZeroGpu;
}
