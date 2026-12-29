import { Fragment } from "react";
import "./InjectionStatusPills.css";
import { useTranslation } from "../../i18n";
import type { BuildInjected } from "../../types";
import { Tooltip } from "./Tooltip";

export interface AutoInjectPreferences {
  runes: boolean;
  spells: boolean;
  items: boolean;
}

export type InjectionCategory = "runes" | "spells" | "items";
export type InjectionPillState = "injected" | "disabled" | "failed";

export interface InjectionStatusPillsProps {
  report: BuildInjected;
  supportsRunes?: boolean;
  supportsSpells?: boolean;
  autoInjectPrefs?: AutoInjectPreferences;
}

const FAILURE_PREFIX_BY_CATEGORY: Record<InjectionCategory, RegExp> = {
  runes: /^(?:falha nas runas|runes failed):\s*(.+)$/i,
  spells: /^(?:falha nos feitiços|spells failed):\s*(.+)$/i,
  items: /^(?:falha nos itens|items failed):\s*(.+)$/i,
};

const SUCCESS_SEGMENT_PATTERN =
  /^(?:runas|feitiços|itens)\s+injetad|^(?:runes|spells|items)\s+injected|^(?:modo|arena|aram)/i;

/**
 * Extracts a concise failure reason for a specific injection category from `report.message`.
 */
export function extractCategoryFailureDetail(
  message: string | undefined,
  category: InjectionCategory
): string | null {
  const trimmed = (message ?? "").trim();
  if (!trimmed) return null;

  const segments = trimmed.split(/\s*\|\s*/).map((part) => part.trim()).filter(Boolean);
  const categoryPattern = FAILURE_PREFIX_BY_CATEGORY[category];
  for (const segment of segments) {
    const match = segment.match(categoryPattern);
    if (match?.[1]?.trim()) {
      return match[1].trim();
    }
  }

  if (segments.length === 1 && !SUCCESS_SEGMENT_PATTERN.test(segments[0])) {
    return segments[0];
  }
  return null;
}

interface ResolvedPillItem {
  category: InjectionCategory;
  label: string;
  symbol: string;
  state: InjectionPillState;
  stateLabel: string;
  tooltipTitle: string;
  tooltipDesc: string;
  failureDetail: string | null;
}

/**
 * Read-only compact status capsule displaying live LCU auto-injection outcomes
 * (`Runes ✓ · Spells ✓ · Items ✓`) with discreet hover/focus tooltips for disabled or failed states.
 */
export function InjectionStatusPills({
  report,
  supportsRunes = true,
  supportsSpells = true,
  autoInjectPrefs,
}: InjectionStatusPillsProps) {
  const { t } = useTranslation();

  const resolveState = (injected: boolean, enabled: boolean): InjectionPillState =>
    injected ? "injected" : enabled ? "failed" : "disabled";

  const symbolFor = (state: InjectionPillState): string =>
    state === "injected" ? "✓" : state === "disabled" ? "–" : "!";

  const stateLabelFor = (state: InjectionPillState): string =>
    state === "injected"
      ? t("injection.injectedStateLabel")
      : state === "disabled"
      ? t("injection.disabledStateLabel")
      : t("injection.failedStateLabel");

  const items: ResolvedPillItem[] = [];

  if (supportsRunes) {
    const state = resolveState(report.runes_injected, autoInjectPrefs?.runes ?? true);
    items.push({
      category: "runes",
      label: t("injection.runesLabel"),
      symbol: symbolFor(state),
      state,
      stateLabel: stateLabelFor(state),
      tooltipTitle:
        state === "injected"
          ? t("injection.runesInjectedTitle")
          : state === "disabled"
          ? t("injection.runesDisabledTitle")
          : t("injection.runesFailedTitle"),
      tooltipDesc:
        state === "injected"
          ? t("injection.injectedDesc")
          : state === "disabled"
          ? t("injection.runesDisabledDesc")
          : t("injection.runesFailedDesc"),
      failureDetail:
        state === "failed" ? extractCategoryFailureDetail(report.message, "runes") : null,
    });
  }

  if (supportsSpells) {
    const state = resolveState(report.spells_injected, autoInjectPrefs?.spells ?? true);
    items.push({
      category: "spells",
      label: t("injection.spellsLabel"),
      symbol: symbolFor(state),
      state,
      stateLabel: stateLabelFor(state),
      tooltipTitle:
        state === "injected"
          ? t("injection.spellsInjectedTitle")
          : state === "disabled"
          ? t("injection.spellsDisabledTitle")
          : t("injection.spellsFailedTitle"),
      tooltipDesc:
        state === "injected"
          ? t("injection.injectedDesc")
          : state === "disabled"
          ? t("injection.spellsDisabledDesc")
          : t("injection.spellsFailedDesc"),
      failureDetail:
        state === "failed" ? extractCategoryFailureDetail(report.message, "spells") : null,
    });
  }

  const itemsState = resolveState(report.items_injected, autoInjectPrefs?.items ?? true);
  items.push({
    category: "items",
    label: t("injection.itemsLabel"),
    symbol: symbolFor(itemsState),
    state: itemsState,
    stateLabel: stateLabelFor(itemsState),
    tooltipTitle:
      itemsState === "injected"
        ? t("injection.itemsInjectedTitle")
        : itemsState === "disabled"
        ? t("injection.itemsDisabledTitle")
        : t("injection.itemsFailedTitle"),
    tooltipDesc:
      itemsState === "injected"
        ? t("injection.injectedDesc")
        : itemsState === "disabled"
        ? t("injection.itemsDisabledDesc")
        : t("injection.itemsFailedDesc"),
    failureDetail:
      itemsState === "failed" ? extractCategoryFailureDetail(report.message, "items") : null,
  });

  const hasFailed = items.some((item) => item.state === "failed");
  const allInjected = items.length > 0 && items.every((item) => item.state === "injected");
  const stripStateClass = hasFailed
    ? "has-failed"
    : allInjected
    ? "is-all-injected"
    : "is-partial";

  return (
    <div
      className={`injection-status-strip ${stripStateClass}`}
      role="status"
      aria-live="polite"
      aria-label={t("injection.statusAriaLabel")}
      data-testid="injection-status-pills"
    >
      {items.map((item, idx) => (
        <Fragment key={item.category}>
          {idx > 0 && (
            <span className="injection-status-sep" aria-hidden="true">
              ·
            </span>
          )}
          <Tooltip
            content={() => (
              <>
                <div className="rich-tooltip-header">
                  <span className="rich-tooltip-title">{item.tooltipTitle}</span>
                </div>
                <p className="rich-tooltip-desc">{item.tooltipDesc}</p>
                {item.failureDetail && (
                  <p className="rich-tooltip-desc injection-tooltip-detail">
                    {item.failureDetail}
                  </p>
                )}
              </>
            )}
            preferredPlacement="bottom"
            triggerClassName={`injection-status-pill is-${item.state}`}
            triggerTestId={`injection-pill-${item.category}`}
            tooltipTestId={`injection-tooltip-${item.category}`}
            ariaLabel={`${item.label}: ${item.stateLabel}`}
          >
            <span className="injection-status-label">{item.label}</span>
            <span className="injection-status-symbol" aria-hidden="true">
              {item.symbol}
            </span>
          </Tooltip>
        </Fragment>
      ))}
    </div>
  );
}
