import { Fragment } from "react";
import { createPortal } from "react-dom";
import { ChampionAbilityMetadata, SkillOrderRecommendation } from "../../types";
import { useTranslation } from "../../i18n";
import { resolveCachedAssetUrl } from "../../utils/assets";
import { SkillOrderCard } from "./SkillOrderCard";
import { useAnchoredPopover } from "./useAnchoredPopover";

interface SkillOrderPopoverProps {
  skillOrder?: SkillOrderRecommendation | null;
  readOnly?: boolean;
  resetKey?: string | number;
}

const SKILL_ORDER_POPOVER_WIDTH = 620;

/**
 * Compact header trigger displaying skill maxing priority (`Q > W > E`) that opens
 * the full 1–18 leveling grid on demand in a viewport-clamped Dark Amethyst portal popover.
 */
export function SkillOrderPopover({
  skillOrder,
  readOnly = false,
  resetKey,
}: SkillOrderPopoverProps) {
  const { t } = useTranslation();
  const {
    open,
    isPositioned,
    popoverId,
    wrapRef,
    triggerRef,
    panelRef,
    portalStyle,
    closePopover,
    togglePopover,
  } = useAnchoredPopover({
    preferredWidth: SKILL_ORDER_POPOVER_WIDTH,
    fallbackHeight: 280,
    resetKey,
  });

  if (!skillOrder) {
    return null;
  }

  const priority = (skillOrder.priority ?? [])
    .map((key) => key.trim().toUpperCase())
    .filter(Boolean);
  const order = (skillOrder.order ?? [])
    .map((key) => key.trim().toUpperCase())
    .filter(Boolean);

  if (priority.length === 0 && order.length === 0) {
    return null;
  }

  const abilitiesByKey = new Map<string, ChampionAbilityMetadata>();
  for (const ability of skillOrder.abilities ?? []) {
    const normalized = ability.key.trim().toUpperCase();
    if (normalized) {
      abilitiesByKey.set(normalized, ability);
    }
  }

  return (
    <div
      ref={wrapRef}
      className={`skill-order-popover-wrap${open ? " is-open" : ""}`}
      data-testid="skill-order-popover-wrap"
    >
      <button
        ref={triggerRef}
        type="button"
        className={`skill-order-trigger${open ? " active" : ""}`}
        data-testid="skill-order-trigger"
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-controls={open ? popoverId : undefined}
        title={t("skills.togglePopoverTitle")}
        onClick={togglePopover}
      >
        <span className="skill-order-trigger-label">{t("skills.title")}</span>

        {priority.length > 0 && (
          <span
            className="skill-priority-chain"
            data-testid="skill-priority-chain"
            aria-label={t("skills.priorityAriaLabel")}
          >
            {priority.map((key, idx) => {
              const ability = abilitiesByKey.get(key);
              const label = ability?.name?.trim() || t("skills.abilityFallback", { key });
              return (
                <Fragment key={`hdr-prio-${key}-${idx}`}>
                  {idx > 0 && (
                    <span className="skill-priority-sep" aria-hidden="true">
                      &gt;
                    </span>
                  )}
                  <span
                    className={`skill-priority-pill skill-key-${key.toLowerCase()}${
                      ability?.icon_url ? "" : " is-text-only"
                    }`}
                  >
                    {ability?.icon_url && (
                      <span className="dd-icon-frame skill-priority-icon-frame">
                        <img
                          src={resolveCachedAssetUrl(ability.icon_url)}
                          alt={label}
                          className="skill-ability-icon"
                          decoding="async"
                          onError={(e) => {
                            (e.currentTarget as HTMLElement).style.display = "none";
                          }}
                        />
                      </span>
                    )}
                    <span className="skill-priority-key">{key}</span>
                  </span>
                </Fragment>
              );
            })}
          </span>
        )}

        <svg
          className="skill-order-trigger-chevron"
          viewBox="0 0 24 24"
          width="14"
          height="14"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <polyline points="6 9 12 15 18 9" />
        </svg>
      </button>

      {open &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={panelRef}
            id={popoverId}
            role="dialog"
            aria-label={t("skills.title")}
            className={`skill-order-popover-panel${isPositioned ? " is-positioned" : ""}`}
            data-testid="skill-order-popover"
            style={portalStyle}
          >
            <SkillOrderCard
              skillOrder={skillOrder}
              readOnly={readOnly}
              onClose={closePopover}
            />
          </div>,
          document.body
        )}
    </div>
  );
}
