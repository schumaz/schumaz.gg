import { useTranslation } from "../../i18n";

export interface ErrorFallbackCardProps {
  scope: "shell" | "tab";
  error: Error;
  onRetry: () => void;
  onReload?: () => void;
  testId?: string;
}

export function ErrorFallbackCard({
  scope,
  error,
  onRetry,
  onReload,
  testId,
}: ErrorFallbackCardProps) {
  const { t } = useTranslation();
  const titleKey = scope === "tab" ? "errorBoundary.tabTitle" : "errorBoundary.shellTitle";
  const descKey = scope === "tab" ? "errorBoundary.tabDesc" : "errorBoundary.shellDesc";

  return (
    <div className="idle-state-container" data-testid={testId}>
      <section className="card idle-card error-boundary-card" role="alert">
        <div className="idle-icon-box is-error" aria-hidden="true">
          <svg
            viewBox="0 0 24 24"
            width="36"
            height="36"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" />
            <line x1="12" y1="9" x2="12" y2="13" />
            <line x1="12" y1="17" x2="12.01" y2="17" />
          </svg>
        </div>
        <h2 className="idle-title">{t(titleKey)}</h2>
        <p className="idle-desc">{t(descKey)}</p>
        {error.message ? (
          <pre className="error-boundary-detail" data-testid="error-boundary-message">
            {error.message}
          </pre>
        ) : null}
        <div className="error-boundary-actions">
          <button
            type="button"
            className="error-boundary-btn"
            data-testid="error-boundary-retry-btn"
            onClick={onRetry}
          >
            {t("common.retry")}
          </button>
          {onReload ? (
            <button
              type="button"
              className="error-boundary-btn is-secondary"
              data-testid="error-boundary-reload-btn"
              onClick={onReload}
            >
              {t("errorBoundary.reloadApp")}
            </button>
          ) : null}
        </div>
      </section>
    </div>
  );
}
