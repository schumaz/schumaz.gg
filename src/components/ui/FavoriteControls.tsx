import { memo } from "react";
import { useTranslation } from "../../i18n";

function StarIcon({ filled, size = 14 }: { filled: boolean; size?: number }) {
  return (
    <svg
      className="favorite-star-svg"
      viewBox="0 0 20 20"
      width={size}
      height={size}
      fill={filled ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth={filled ? "1.35" : "1.75"}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M10 2.4l2.32 4.7 5.18.75-3.75 3.66.89 5.16L10 14.23l-4.64 2.44.89-5.16L2.5 7.85l5.18-.75L10 2.4z" />
    </svg>
  );
}

export interface FavoriteStarButtonProps {
  championName: string;
  isFavorite: boolean;
  onToggle: () => void;
  size?: "row" | "hero";
  testId?: string;
}

/**
 * Visible per-champion favorite toggle button for tier list rows and detail headers.
 */
export const FavoriteStarButton = memo(function FavoriteStarButton({
  championName,
  isFavorite,
  onToggle,
  size = "row",
  testId,
}: FavoriteStarButtonProps) {
  const { t } = useTranslation();
  const label = isFavorite
    ? t("favorites.removeAria", { name: championName })
    : t("favorites.addAria", { name: championName });

  return (
    <button
      type="button"
      className={`champ-favorite-btn${size === "hero" ? " is-hero" : ""}${isFavorite ? " is-active" : ""}`}
      aria-pressed={isFavorite}
      aria-label={label}
      title={label}
      onClick={onToggle}
      data-testid={testId}
    >
      <StarIcon filled={isFavorite} size={size === "hero" ? 17 : 14} />
    </button>
  );
});

export interface FavoritesFilterPillProps {
  active: boolean;
  count: number;
  disabled?: boolean;
  onToggle: () => void;
  testId?: string;
  className?: string;
}

/**
 * Quick filter pill toggling Favorites-only view in tier list toolbars.
 */
export const FavoritesFilterPill = memo(function FavoritesFilterPill({
  active,
  count,
  disabled = false,
  onToggle,
  testId,
  className,
}: FavoritesFilterPillProps) {
  const { t } = useTranslation();

  return (
    <button
      type="button"
      className={`favorites-filter-pill${active ? " active" : ""}${className ? ` ${className}` : ""}`}
      aria-pressed={active}
      aria-label={t("favorites.filterAria")}
      disabled={disabled}
      onClick={onToggle}
      data-testid={testId}
    >
      <StarIcon filled={active} />
      <span>{t("favorites.filterLabel")}</span>
      {count > 0 && <span className="favorites-filter-count">{count}</span>}
    </button>
  );
});
