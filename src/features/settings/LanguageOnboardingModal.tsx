import { useRef, type KeyboardEvent } from "react";
import "./OnboardingModal.css";
import { AppLocale, useTranslation } from "../../i18n";
import { useModalFocusTrap } from "../../hooks/useModalFocusTrap";
import { LanguageFlag } from "../../components/ui/LanguageFlag";

interface LanguageOnboardingModalProps {
  selectedLocale: AppLocale;
  onSelectLocale: (locale: AppLocale) => void;
  onConfirm: () => void;
}

export function LanguageOnboardingModal({
  selectedLocale,
  onSelectLocale,
  onConfirm,
}: LanguageOnboardingModalProps) {
  const { t } = useTranslation();
  const dialogRef = useRef<HTMLDivElement | null>(null);

  useModalFocusTrap(dialogRef);

  const handleRadioKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const { key } = e;
    if (
      key !== "ArrowLeft" &&
      key !== "ArrowRight" &&
      key !== "ArrowUp" &&
      key !== "ArrowDown" &&
      key !== "Home" &&
      key !== "End"
    ) {
      return;
    }
    e.preventDefault();
    const next: AppLocale =
      key === "Home"
        ? "en_US"
        : key === "End"
          ? "pt_BR"
          : selectedLocale === "en_US"
            ? "pt_BR"
            : "en_US";
    onSelectLocale(next);
    e.currentTarget.querySelector<HTMLButtonElement>(`[data-testid="onboarding-lang-${next}"]`)?.focus();
  };

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      className="language-onboarding-backdrop"
      data-testid="language-onboarding-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="language-onboarding-title"
      aria-describedby="language-onboarding-subtitle"
    >
      <div className="card language-onboarding-card">
        <span className="idle-brand-pill language-onboarding-badge">{t("onboarding.badge")}</span>

        <h2 id="language-onboarding-title" className="language-onboarding-title">
          {t("onboarding.title")}
        </h2>
        <p id="language-onboarding-subtitle" className="language-onboarding-subtitle">
          {t("onboarding.subtitle")}
        </p>

        <div
          className="language-onboarding-grid"
          role="radiogroup"
          aria-label={t("onboarding.ariaGroup")}
          onKeyDown={handleRadioKeyDown}
        >
          <button
            type="button"
            role="radio"
            aria-checked={selectedLocale === "en_US"}
            tabIndex={selectedLocale === "en_US" ? 0 : -1}
            className={`language-flag-card ${selectedLocale === "en_US" ? "active" : ""}`}
            data-testid="onboarding-lang-en_US"
            onClick={() => onSelectLocale("en_US")}
          >
            <div className="language-flag-frame">
              <LanguageFlag locale="en_US" className="language-flag-hero" />
            </div>
            <div className="language-flag-meta">
              <strong className="language-flag-name">{t("onboarding.englishName")}</strong>
              <span className="language-flag-region">{t("onboarding.englishRegion")}</span>
            </div>
          </button>

          <button
            type="button"
            role="radio"
            aria-checked={selectedLocale === "pt_BR"}
            tabIndex={selectedLocale === "pt_BR" ? 0 : -1}
            className={`language-flag-card ${selectedLocale === "pt_BR" ? "active" : ""}`}
            data-testid="onboarding-lang-pt_BR"
            onClick={() => onSelectLocale("pt_BR")}
          >
            <div className="language-flag-frame">
              <LanguageFlag locale="pt_BR" className="language-flag-hero" />
            </div>
            <div className="language-flag-meta">
              <strong className="language-flag-name">{t("onboarding.portugueseName")}</strong>
              <span className="language-flag-region">{t("onboarding.portugueseRegion")}</span>
            </div>
          </button>
        </div>

        <button
          type="button"
          className="language-continue-btn"
          data-testid="onboarding-continue-btn"
          onClick={onConfirm}
        >
          {t("onboarding.continueBtn")}
        </button>
      </div>
    </div>
  );
}
