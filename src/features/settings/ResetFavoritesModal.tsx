import { useEffect, useRef } from "react";
import "../../components/ui/Modal.css";
import "./ClearCacheModal.css";
import { createPortal } from "react-dom";
import { useModalFocusTrap } from "../../hooks/useModalFocusTrap";
import { useTranslation } from "../../i18n";

interface ResetFavoritesModalProps {
  count: number;
  onConfirm: () => void;
  onClose: () => void;
}

export function ResetFavoritesModal({
  count,
  onConfirm,
  onClose,
}: ResetFavoritesModalProps) {
  const { t } = useTranslation();
  const dialogRef = useRef<HTMLDivElement | null>(null);

  useModalFocusTrap(dialogRef);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  const description =
    count === 1
      ? t("settings.favoritesModalDescSingular", { count })
      : t("settings.favoritesModalDescPlural", { count });

  return createPortal(
    <div
      className="modal-backdrop"
      data-testid="reset-favorites-modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="card modal-dialog is-danger settings-cache-confirm-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="reset-favorites-modal-title"
        aria-describedby="reset-favorites-modal-desc"
        data-testid="reset-favorites-modal"
      >
        <div className="modal-header">
          <span className="modal-warning-icon" aria-hidden="true">
            !
          </span>
          <h3 id="reset-favorites-modal-title" className="modal-title">
            {t("settings.favoritesModalTitle")}
          </h3>
        </div>

        <p id="reset-favorites-modal-desc" className="modal-desc is-danger">
          {description}
        </p>

        <div className="modal-actions">
          <button
            type="button"
            className="modal-btn modal-btn-secondary"
            data-testid="reset-favorites-cancel-btn"
            onClick={onClose}
          >
            {t("settings.favoritesModalCancel")}
          </button>
          <button
            type="button"
            className="modal-btn modal-btn-danger"
            data-testid="reset-favorites-confirm-btn"
            onClick={onConfirm}
          >
            {t("settings.favoritesModalConfirm")}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
