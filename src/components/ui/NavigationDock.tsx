import { memo, useRef } from "react";
import type { ActiveTab } from "../../types";
import { useTranslation } from "../../i18n";
import { useDockPillIndicator } from "./useDockPillIndicator";

export const ARAM_DOCK_ICON_URL =
  "https://raw.communitydragon.org/latest/plugins/rcp-be-lol-game-data/global/default/content/src/leagueclient/gamemodeassets/aram/img/game-select-icon-active.png";

export const DOCK_TAB_ORDER = [
  "profile",
  "runes",
  "ranked",
  "arena",
  "aram",
  "settings",
] as const satisfies readonly ActiveTab[];

interface NavigationDockProps {
  activeTab: ActiveTab;
  onTabChange: (tab: ActiveTab) => void;
  hasActiveChampSelect?: boolean;
  onRankedClick?: () => void;
  onArenaClick?: () => void;
  onAramClick?: () => void;
  aramIconSrc?: string;
}

export const NavigationDock = memo(function NavigationDock({
  activeTab,
  onTabChange,
  hasActiveChampSelect = false,
  onRankedClick,
  onArenaClick,
  onAramClick,
  aramIconSrc = ARAM_DOCK_ICON_URL,
}: NavigationDockProps) {
  const { t, locale } = useTranslation();
  const navRef = useRef<HTMLElement | null>(null);
  const pill = useDockPillIndicator(navRef, activeTab, locale);
  const showRunesChampSelectDot = hasActiveChampSelect && activeTab !== "runes";

  return (
    <nav
      ref={navRef}
      className={`floating-dock${pill.visible ? " has-pill-indicator" : ""}`}
      aria-label={t("nav.ariaLabel")}
    >
      {pill.visible && (
        <span
          className={`dock-active-pill${pill.animated ? " is-animated" : ""}`}
          style={{
            width: `${pill.width}px`,
            height: `${pill.height}px`,
            transform: `translate3d(${pill.left}px, ${pill.top}px, 0)`,
          }}
          aria-hidden="true"
        />
      )}

      <button
        type="button"
        className={`dock-btn ${activeTab === "profile" ? "active" : ""}`}
        onClick={() => onTabChange("profile")}
        aria-current={activeTab === "profile" ? "page" : undefined}
        aria-keyshortcuts="Control+1"
        title={`${t("nav.profile")} (Ctrl+1)`}
      >
        <svg
          className="dock-icon"
          viewBox="0 0 24 24"
          width="18"
          height="18"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
          <circle cx="12" cy="7" r="4" />
        </svg>
        <span>{t("nav.profile")}</span>
      </button>

      <button
        type="button"
        className={`dock-btn ${activeTab === "runes" ? "active" : ""}`}
        onClick={() => onTabChange("runes")}
        aria-current={activeTab === "runes" ? "page" : undefined}
        aria-keyshortcuts="Control+2"
        title={`${t("nav.runes")} (Ctrl+2)`}
      >
        <svg
          className="dock-icon"
          viewBox="0 0 24 24"
          width="18"
          height="18"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <polygon points="12 2 2 7 12 12 22 7 12 2" />
          <polyline points="2 17 12 22 22 17" />
          <polyline points="2 12 12 17 22 12" />
        </svg>
        <span>{t("nav.runes")}</span>
        {showRunesChampSelectDot && (
          <span
            className="dock-champ-select-dot"
            data-testid="dock-runes-champ-select-dot"
            aria-hidden="true"
          />
        )}
      </button>

      <button
        type="button"
        className={`dock-btn ${activeTab === "ranked" ? "active" : ""}`}
        onClick={() => {
          if (onRankedClick) {
            onRankedClick();
          } else {
            onTabChange("ranked");
          }
        }}
        aria-current={activeTab === "ranked" ? "page" : undefined}
        aria-keyshortcuts="Control+3"
        title={`${t("nav.ranked")} (Ctrl+3)`}
      >
        <svg
          className="dock-icon"
          viewBox="0 0 24 24"
          width="18"
          height="18"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6" />
          <path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18" />
          <path d="M4 22h16" />
          <path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22" />
          <path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22" />
          <path d="M18 2H6v7a6 6 0 0 0 12 0V2Z" />
        </svg>
        <span>{t("nav.ranked")}</span>
      </button>

      <button
        type="button"
        className={`dock-btn ${activeTab === "arena" ? "active" : ""}`}
        onClick={() => {
          if (onArenaClick) {
            onArenaClick();
          } else {
            onTabChange("arena");
          }
        }}
        aria-current={activeTab === "arena" ? "page" : undefined}
        aria-keyshortcuts="Control+4"
        title={`${t("nav.arena")} (Ctrl+4)`}
      >
        <svg
          className="dock-icon"
          viewBox="0 0 24 24"
          width="18"
          height="18"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <polyline points="14.5 17.5 3 6 3 3 6 3 17.5 14.5" />
          <line x1="13" y1="19" x2="19" y2="13" />
          <line x1="16" y1="16" x2="20" y2="20" />
          <line x1="19" y1="21" x2="21" y2="19" />
          <polyline points="14.5 6.5 18 3 21 3 21 6 17.5 9.5" />
          <line x1="5" y1="14" x2="9" y2="18" />
          <line x1="7" y1="17" x2="4" y2="20" />
          <line x1="3" y1="19" x2="5" y2="21" />
        </svg>
        <span>{t("nav.arena")}</span>
      </button>

      <button
        type="button"
        className={`dock-btn ${activeTab === "aram" ? "active" : ""}`}
        onClick={() => {
          if (onAramClick) {
            onAramClick();
          } else {
            onTabChange("aram");
          }
        }}
        aria-current={activeTab === "aram" ? "page" : undefined}
        aria-keyshortcuts="Control+5"
        title={`${t("nav.aram")} (Ctrl+5)`}
      >
        <img
          src={aramIconSrc}
          alt=""
          className="dock-icon dock-icon-img"
          width={18}
          height={18}
          decoding="async"
        />
        <span>{t("nav.aram")}</span>
      </button>

      <button
        type="button"
        className={`dock-btn ${activeTab === "settings" ? "active" : ""}`}
        onClick={() => onTabChange("settings")}
        aria-current={activeTab === "settings" ? "page" : undefined}
        aria-keyshortcuts="Control+6"
        title={`${t("nav.settings")} (Ctrl+6)`}
      >
        <svg
          className="dock-icon"
          viewBox="0 0 24 24"
          width="18"
          height="18"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" />
        </svg>
        <span>{t("nav.settings")}</span>
      </button>
    </nav>
  );
});
