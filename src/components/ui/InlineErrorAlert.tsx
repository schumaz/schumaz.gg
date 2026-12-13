import { memo } from "react";
import { useTranslation } from "../../i18n";

interface InlineErrorAlertProps {
  message: string | null | undefined;
  onRetry?: () => void;
  retryDisabled?: boolean;
  testId?: string;
}

/**
 * Compact, discrete inline error banner rendered above already-loaded build or profile views
 * when a subsequent filter, refresh, or build fetch fails.
 */
export const InlineErrorAlert = memo(function InlineErrorAlert({
  message,
  onRetry,
  retryDisabled = false,
  testId,
}: InlineErrorAlertProps) {
  const { t } = useTranslation();

  if (!message) return null;

  return (
    <div className="inline-error-alert" role="alert" data-testid={testId}>
      <div className="inline-error-alert-body">
        <svg
          className="inline-error-alert-icon"
          viewBox="0 0 24 24"
          width="15"
          height="15"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <circle cx="12" cy="12" r="10" />
          <line x1="12" y1="8" x2="12" y2="12" />
          <line x1="12" y1="16" x2="12.01" y2="16" />
        </svg>
        <span className="inline-error-alert-text">
          <strong>{t("common.errorPrefix")}</strong> {message}
        </span>
      </div>
      {onRetry && (
        <button
          type="button"
          className="inline-error-alert-retry"
          onClick={onRetry}
          disabled={retryDisabled}
        >
          {t("common.retry")}
        </button>
      )}
    </div>
  );
});
