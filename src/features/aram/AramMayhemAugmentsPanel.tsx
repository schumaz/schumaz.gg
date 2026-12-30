import { memo, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "../../i18n";
import { AramAugmentEntry } from "../../types";
import { resolveCachedAssetUrl } from "../../utils/assets";
import { getAugmentRarityFilterOptions } from "../../utils/augmentRarity";
import { ListSkeleton, LoadingDots } from "../../components/ui/LoadingIndicators";
import { SearchInput } from "../../components/ui/SearchInput";
import {
  AugmentRarityFilter,
  getAugmentRarityInfo,
  getAugmentTierClass,
  getAugmentTierLabel,
} from "./aramHelpers";

const MAX_ICON_RETRIES = 2;
const ICON_RETRY_DELAYS_MS = [400, 1000] as const;

function getAugmentInitials(name: string): string {
  return name.trim().slice(0, 2).toUpperCase() || "?";
}

interface AugmentIconProps {
  iconUrl: string;
  name: string;
  rarityClassName: string;
}

interface AugmentIconState {
  forUrl: string;
  retryCount: number;
  status: "idle" | "waiting" | "failed";
}

const AugmentIcon = memo(function AugmentIcon({
  iconUrl,
  name,
  rarityClassName,
}: AugmentIconProps) {
  const [state, setState] = useState<AugmentIconState>(() => ({
    forUrl: iconUrl,
    retryCount: 0,
    status: "idle",
  }));
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const activeState =
    state.forUrl === iconUrl
      ? state
      : { forUrl: iconUrl, retryCount: 0, status: "idle" as const };
  const resolvedUrl = resolveCachedAssetUrl(iconUrl);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [iconUrl]);

  const handleError = () => {
    if (activeState.retryCount < MAX_ICON_RETRIES) {
      const delayMs = ICON_RETRY_DELAYS_MS[activeState.retryCount] ?? 1000;
      const nextRetry = activeState.retryCount + 1;
      setState({ forUrl: iconUrl, retryCount: activeState.retryCount, status: "waiting" });
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
      }
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        setState((prev) =>
          prev.forUrl === iconUrl
            ? { forUrl: iconUrl, retryCount: nextRetry, status: "idle" }
            : prev
        );
      }, delayMs);
    } else {
      setState({ forUrl: iconUrl, retryCount: activeState.retryCount, status: "failed" });
    }
  };

  const srcWithRetry =
    activeState.retryCount === 0
      ? resolvedUrl
      : `${resolvedUrl}${resolvedUrl.includes("?") ? "&" : "?"}retry=${activeState.retryCount}`;

  return (
    <div className={`aram-augment-icon-frame ${rarityClassName}`}>
      {!resolvedUrl || activeState.status === "failed" ? (
        <span className="aram-icon-fallback" data-testid="aram-augment-icon-fallback">
          {getAugmentInitials(name)}
        </span>
      ) : activeState.status === "waiting" ? (
        <span className="aram-icon-fallback" aria-hidden="true" />
      ) : (
        <img
          src={srcWithRetry}
          alt={name}
          className="aram-augment-icon"
          loading="lazy"
          decoding="async"
          onError={handleError}
        />
      )}
    </div>
  );
});

interface AramMayhemAugmentsListBodyProps {
  augmentsLoading: boolean;
  augmentsError: string | null;
  currentAugments: AramAugmentEntry[];
  onRetryAugments: () => void;
}

const AramMayhemAugmentsListBody = memo(function AramMayhemAugmentsListBody({
  augmentsLoading,
  augmentsError,
  currentAugments,
  onRetryAugments,
}: AramMayhemAugmentsListBodyProps) {
  const { t } = useTranslation();

  return (
    <div className="aram-scroll-body" data-testid="aram-augments-list">
      {augmentsLoading ? (
        <div className="loading-skeleton-shell" data-testid="aram-augments-loading">
          <div className="loading-banner">
            <div className="spinner" />
            <span>{t("aram.loadingAugments")}</span>
            <LoadingDots size="sm" testId="aram-augments-loading-dots" />
          </div>
          <ListSkeleton rows={5} variant="augments" testId="aram-augments-skeleton" />
        </div>
      ) : augmentsError ? (
        <div className="tierlist-state-box">
          <span className="tierlist-error-text">{augmentsError}</span>
          <button type="button" className="tierlist-retry-btn" onClick={onRetryAugments}>
            {t("common.retry")}
          </button>
        </div>
      ) : currentAugments.length === 0 ? (
        <div className="tierlist-state-box">
          <span>{t("aram.noAugmentsFound")}</span>
        </div>
      ) : (
        currentAugments.map((aug) => {
          const rarityInfo = getAugmentRarityInfo(aug.rarity, t);
          return (
            <div key={aug.id} className="aram-augment-row">
              <AugmentIcon
                iconUrl={aug.icon_url}
                name={aug.name}
                rarityClassName={rarityInfo.className}
              />

              <span className={`aram-aug-tier-badge ${getAugmentTierClass(aug.tier)}`}>
                {getAugmentTierLabel(aug.tier)}
              </span>

              <div className="aram-augment-info">
                <div className="aram-augment-top">
                  <strong className="aram-augment-name">{aug.name}</strong>
                  <span className={`augment-rarity-tag ${rarityInfo.className}`}>
                    {rarityInfo.label}
                  </span>
                  {(aug.popular ?? 0) > 0 && (
                    <span className="aram-aug-pick">
                      {t("aram.augmentPickRate", { rate: (aug.popular ?? 0).toFixed(1) })}
                    </span>
                  )}
                </div>
                {aug.desc && <p className="aram-augment-desc">{aug.desc}</p>}
              </div>
            </div>
          );
        })
      )}
    </div>
  );
});

interface AramMayhemAugmentsPanelProps {
  rarityFilter: AugmentRarityFilter;
  onSelectRarityFilter: (rarity: AugmentRarityFilter) => void;
  augmentSearch: string;
  onAugmentSearchChange: (val: string) => void;
  augmentsLoading: boolean;
  augmentsError: string | null;
  currentAugments: AramAugmentEntry[];
  onRetryAugments: () => void;
}

export const AramMayhemAugmentsPanel = memo(function AramMayhemAugmentsPanel({
  rarityFilter,
  onSelectRarityFilter,
  augmentSearch,
  onAugmentSearchChange,
  augmentsLoading,
  augmentsError,
  currentAugments,
  onRetryAugments,
}: AramMayhemAugmentsPanelProps) {
  const { t } = useTranslation();

  const rarityFilterOptions = useMemo(() => getAugmentRarityFilterOptions(t, "aram"), [t]);

  return (
    <>
      <div className="aram-augments-controls">
        <div
          className="segmented-control aram-rarity-filter"
          role="group"
          aria-label={t("aram.filterRarityAria")}
        >
          {rarityFilterOptions.map((opt) => (
            <button
              key={String(opt.id)}
              type="button"
              className={`segment-btn ${rarityFilter === opt.id ? "active" : ""}`}
              aria-pressed={rarityFilter === opt.id}
              onClick={() => onSelectRarityFilter(opt.id)}
            >
              {opt.dot && <span className={`augment-rarity-dot ${opt.dot}`} />}
              <span>{opt.label}</span>
            </button>
          ))}
        </div>

        <SearchInput
          value={augmentSearch}
          onChange={onAugmentSearchChange}
          placeholder={t("aram.searchAugmentPlaceholder")}
          ariaLabel={t("aram.searchAugmentAria")}
          clearAriaLabel={t("aram.clearSearchAugmentAria")}
          className="aram-aug-search"
        />
      </div>

      <AramMayhemAugmentsListBody
        augmentsLoading={augmentsLoading}
        augmentsError={augmentsError}
        currentAugments={currentAugments}
        onRetryAugments={onRetryAugments}
      />
    </>
  );
});
