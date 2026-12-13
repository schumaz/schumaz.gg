import { memo, PureComponent, useCallback, type ErrorInfo, type ReactNode } from "react";
import type { ActiveTab } from "../../types";
import { ErrorFallbackCard } from "./ErrorFallbackCard";
import { StatusDock } from "./StatusDock";

export interface ErrorFallbackRenderProps {
  error: Error;
  resetError: () => void;
}

export interface ErrorBoundaryProps {
  children: ReactNode;
  fallback?: ReactNode | ((props: ErrorFallbackRenderProps) => ReactNode);
  resetKeys?: readonly unknown[];
  onReset?: () => void;
  onError?: (error: Error, info: ErrorInfo) => void;
}

interface ErrorBoundaryState {
  error: Error | null;
}

function haveResetKeysChanged(
  prevKeys?: readonly unknown[],
  nextKeys?: readonly unknown[]
): boolean {
  if (prevKeys === nextKeys) {
    return false;
  }
  if (!prevKeys || !nextKeys || prevKeys.length !== nextKeys.length) {
    return true;
  }
  return prevKeys.some((item, index) => !Object.is(item, nextKeys[index]));
}

/**
 * Isolates render exceptions in React subtrees so unexpected payloads cannot crash the whole shell.
 */
export class ErrorBoundary extends PureComponent<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return {
      error: error instanceof Error ? error : new Error(String(error)),
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("[ErrorBoundary]", error, info.componentStack);
    this.props.onError?.(error, info);
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (
      this.state.error !== null &&
      haveResetKeysChanged(prevProps.resetKeys, this.props.resetKeys)
    ) {
      this.setState({ error: null });
    }
  }

  resetError = (): void => {
    this.setState({ error: null });
    this.props.onReset?.();
  };

  render(): ReactNode {
    const { error } = this.state;
    const { children, fallback } = this.props;

    if (!error) {
      return children;
    }

    if (typeof fallback === "function") {
      return fallback({ error, resetError: this.resetError });
    }

    if (fallback !== undefined) {
      return fallback;
    }

    return <ErrorFallbackCard scope="shell" error={error} onRetry={this.resetError} />;
  }
}

interface TabErrorBoundaryProps {
  tabId: ActiveTab;
  isActive: boolean;
  resetKeys?: readonly unknown[];
  onReset?: () => void;
  onError?: (error: Error, info: ErrorInfo) => void;
  children: ReactNode;
}

/**
 * Wraps an individual tab inside `.tabs-viewport`, preserving tab visibility classes when it fails.
 */
export const TabErrorBoundary = memo(function TabErrorBoundary({
  tabId,
  isActive,
  resetKeys,
  onReset,
  onError,
  children,
}: TabErrorBoundaryProps) {
  const renderFallback = useCallback(
    ({ error, resetError }: ErrorFallbackRenderProps) => (
      <div
        className={`tab-content ${isActive ? "active-tab" : "inactive-tab"}`}
        data-tab={tabId}
        data-testid={`tab-error-boundary-${tabId}`}
        aria-hidden={!isActive || undefined}
      >
        <ErrorFallbackCard
          scope="tab"
          error={error}
          onRetry={resetError}
          testId={`tab-error-card-${tabId}`}
        />
      </div>
    ),
    [isActive, tabId]
  );

  return (
    <ErrorBoundary
      resetKeys={resetKeys}
      onReset={onReset}
      onError={onError}
      fallback={renderFallback}
    >
      {children}
    </ErrorBoundary>
  );
});

interface ShellErrorBoundaryProps {
  children: ReactNode;
  resetKeys?: readonly unknown[];
  onReset?: () => void;
  onReload?: () => void;
  onError?: (error: Error, info: ErrorInfo) => void;
}

const defaultReloadApp = () => {
  window.location.reload();
};

/**
 * Isolates workspace exceptions inside `App` while keeping `StatusDock` mounted outside.
 */
export const ShellErrorBoundary = memo(function ShellErrorBoundary({
  children,
  resetKeys,
  onReset,
  onReload = defaultReloadApp,
  onError,
}: ShellErrorBoundaryProps) {
  const renderFallback = useCallback(
    ({ error, resetError }: ErrorFallbackRenderProps) => (
      <div className="error-boundary-shell-body" data-testid="shell-error-boundary">
        <ErrorFallbackCard
          scope="shell"
          error={error}
          onRetry={resetError}
          onReload={onReload}
          testId="shell-error-card"
        />
      </div>
    ),
    [onReload]
  );

  return (
    <ErrorBoundary
      resetKeys={resetKeys}
      onReset={onReset}
      onError={onError}
      fallback={renderFallback}
    >
      {children}
    </ErrorBoundary>
  );
});

interface RootErrorBoundaryProps extends Omit<ShellErrorBoundaryProps, "resetKeys"> {
  renderStatusDock?: () => ReactNode;
}

/**
 * Root boundary for `main.tsx` that preserves borderless `StatusDock` controls if `App` crashes.
 */
export function RootErrorBoundary({
  children,
  onReset,
  onReload = defaultReloadApp,
  onError,
  renderStatusDock,
}: RootErrorBoundaryProps) {
  const renderFallback = useCallback(
    ({ error, resetError }: ErrorFallbackRenderProps) => (
      <main className="container" data-testid="root-error-boundary">
        <ErrorBoundary fallback={null}>
          {renderStatusDock ? renderStatusDock() : <StatusDock summoner={null} />}
        </ErrorBoundary>
        <div className="error-boundary-shell-body">
          <ErrorFallbackCard
            scope="shell"
            error={error}
            onRetry={resetError}
            onReload={onReload}
            testId="root-error-card"
          />
        </div>
      </main>
    ),
    [onReload, renderStatusDock]
  );

  return (
    <ErrorBoundary onReset={onReset} onError={onError} fallback={renderFallback}>
      {children}
    </ErrorBoundary>
  );
}
