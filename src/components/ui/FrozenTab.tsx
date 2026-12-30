import { memo, type ReactNode } from "react";

export interface FrozenTabProps {
  isActive: boolean;
  children: ReactNode;
}

/**
 * Freezes inactive visited tabs so cross-tab state changes skip re-rendering
 * hidden subtrees until the tab transitions back to active.
 */
export const FrozenTab = memo(
  function FrozenTab({ children }: FrozenTabProps) {
    return children;
  },
  (prev, next) => !prev.isActive && !next.isActive
);
