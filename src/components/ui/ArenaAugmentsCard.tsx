import { useMemo, useState } from "react";
import type { ArenaAugmentEntry } from "../../types";
import { useTranslation } from "../../i18n";
import { resolveCachedAssetUrl } from "../../utils/assets";
import { AugmentTooltipContent } from "./MatchTooltips";
import { SearchInput } from "./SearchInput";
import { Tooltip } from "./Tooltip";

export type ArenaAugmentRarityFilter = "all" | 1 | 4 | 8;

export interface ArenaAugmentsCardProps {
  augments: ArenaAugmentEntry[];
  showModeNotice?: boolean;
  initialRarityFilter?: ArenaAugmentRarityFilter;
}

function normalizeAugmentSearch(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, "");
}

function getRarityVisualMeta(
  rarity: number,
  t: ReturnType<typeof useTranslation>["t"]
): { className: string; label: string } {
  if (rarity === 1) return { className: "rarity-silver", label: t("arena.raritySilver") };
  if (rarity === 4) return { className: "rarity-gold", label: t("arena.rarityGold") };
  if (rarity === 8) return { className: "rarity-prismatic", label: t("arena.rarityPrismatic") };
  return { className: "rarity-neutral", label: "" };
}

/**
 * Shared Arena (`CHERRY` / 3x6) augments card with rarity filtering, instant search,
 * full rich tooltips, and an optional compact notice for Arena mode.
 */
export function ArenaAugmentsCard({
  augments,
  showModeNotice = false,
  initialRarityFilter = "all",
}: ArenaAugmentsCardProps) {
  const { t, formatNumber } = useTranslation();
  const [rarityFilter, setRarityFilter] = useState<ArenaAugmentRarityFilter>(initialRarityFilter);
  const [augmentSearch, setAugmentSearch] = useState("");

  const rarityOptions = useMemo(
    () => [
      { id: "all" as const, label: t("arena.rarityAll"), dot: "" },
      { id: 1 as const, label: t("arena.raritySilver"), dot: "dot-silver" },
      { id: 4 as const, label: t("arena.rarityGold"), dot: "dot-gold" },
      { id: 8 as const, label: t("arena.rarityPrismatic"), dot: "dot-prismatic" },
    ],
    [t]
  );

  const visibleAugments = useMemo(() => {
    const query = normalizeAugmentSearch(augmentSearch);
    return augments.filter((aug) => {
      if (rarityFilter !== "all" && aug.rarity !== rarityFilter) return false;
      if (query && !normalizeAugmentSearch(aug.name).includes(query)) return false;
      return true;
    });
  }, [augments, rarityFilter, augmentSearch]);

  const hasActiveSearch = augmentSearch.trim().length > 0;

  return (
    <section className="card arena-augments-card" data-testid="arena-augments-card">
      {showModeNotice && (
        <div className="arena-mode-notice" data-testid="arena-mode-notice">
          <span className="arena-mode-notice-badge">{t("arena.modeNoticeBadge")}</span>
          <span className="arena-mode-notice-text">{t("arena.modeNoticeText")}</span>
        </div>
      )}

      <div className="arena-panel-header">
        <div className="arena-panel-title-row">
          <h2>{t("arena.augmentsTitle")}</h2>
          {augments.length > 0 && (
            <span className="arena-count-pill">{visibleAugments.length}</span>
          )}
        </div>

        <div className="arena-augments-controls">
          <div
            className="segmented-control arena-rarity-filter"
            role="group"
            aria-label={t("arena.rarityFilterAria")}
            data-testid="arena-rarity-filter"
          >
            {rarityOptions.map((opt) => (
              <button
                key={String(opt.id)}
                type="button"
                className={`segment-btn ${rarityFilter === opt.id ? "active" : ""}`}
                data-testid={`arena-rarity-btn-${opt.id}`}
                onClick={() => setRarityFilter(opt.id)}
              >
                {opt.dot && <span className={`aram-rarity-dot ${opt.dot}`} />}
                <span>{opt.label}</span>
              </button>
            ))}
          </div>

          <SearchInput
            value={augmentSearch}
            onChange={setAugmentSearch}
            placeholder={t("arena.searchAugmentPlaceholder")}
            ariaLabel={t("arena.searchAugmentAria")}
            clearAriaLabel={t("arena.clearSearchAugmentAria")}
            className="arena-aug-search"
            testId="arena-augment-search"
          />
        </div>
      </div>

      <div className="arena-augments-list" data-testid="arena-augments-list">
        {visibleAugments.length === 0 ? (
          <div className="arena-empty-box" data-testid="arena-augments-empty">
            <span>
              {augments.length === 0
                ? t("arena.augmentsEmpty")
                : hasActiveSearch
                  ? t("arena.augmentsSearchEmpty")
                  : t("arena.augmentsFilterEmpty")}
            </span>
          </div>
        ) : (
          visibleAugments.map((aug) => {
            const rarityMeta = getRarityVisualMeta(aug.rarity, t);
            const hasTop3 = typeof aug.win_rate === "number" && aug.win_rate > 0;
            const hasFirst = typeof aug.first_place_rate === "number" && aug.first_place_rate > 0;
            const hasAvg = typeof aug.avg_placement === "number" && aug.avg_placement > 0;

            const tooltipStatsParts: string[] = [];
            if (hasTop3) {
              tooltipStatsParts.push(`${(aug.win_rate ?? 0).toFixed(1)}% ${t("arena.top3Short")}`);
            }
            if (hasFirst) {
              tooltipStatsParts.push(
                `${(aug.first_place_rate ?? 0).toFixed(1)}% ${t("arena.firstPlaceShort")}`
              );
            } else if (hasAvg) {
              tooltipStatsParts.push(
                `#${(aug.avg_placement ?? 0).toFixed(1)} ${t("arena.avgPlaceShort")}`
              );
            }
            if (aug.play > 0) {
              tooltipStatsParts.push(
                `${formatNumber(aug.play)} ${t(
                  aug.play === 1 ? "common.gamesSingular" : "common.gamesPlural"
                )}`
              );
            }
            const tooltipSubtitle = tooltipStatsParts.join(" · ");

            return (
              <Tooltip
                key={aug.id}
                content={
                  <AugmentTooltipContent
                    augmentId={aug.id}
                    metadata={aug}
                    subtitle={tooltipSubtitle || undefined}
                  />
                }
                triggerClassName="ui-tooltip-trigger-block"
                ariaLabel={aug.name}
                tooltipTestId={`arena-augment-tooltip-${aug.id}`}
              >
                <div
                  className="arena-augment-row"
                  data-testid={`arena-augment-${aug.id}`}
                >
                  <div className={`arena-augment-icon-frame ${rarityMeta.className}`}>
                    {aug.icon_url ? (
                      <img
                        src={resolveCachedAssetUrl(aug.icon_url)}
                        alt={aug.name}
                        className="arena-augment-icon"
                        loading="lazy"
                        decoding="async"
                        onError={(e) => {
                          (e.target as HTMLElement).style.display = "none";
                        }}
                      />
                    ) : (
                      <span className="arena-icon-fallback">
                        {aug.name.slice(0, 2).toUpperCase()}
                      </span>
                    )}
                  </div>

                  <div className="arena-augment-info">
                    <div className="arena-augment-top">
                      <strong className="arena-augment-name">{aug.name}</strong>
                      {rarityMeta.label && (
                        <span className={`aram-rarity-tag ${rarityMeta.className}`}>
                          {rarityMeta.label}
                        </span>
                      )}
                      <div className="arena-augment-stats">
                        {hasTop3 && (
                          <span
                            className={`arena-stat-chip ${(aug.win_rate ?? 0) >= 55 ? "is-high" : ""}`}
                          >
                            {(aug.win_rate ?? 0).toFixed(1)}% {t("arena.top3Short")}
                          </span>
                        )}
                        {hasFirst && (
                          <span className="arena-stat-chip is-accent">
                            {(aug.first_place_rate ?? 0).toFixed(1)}% {t("arena.firstPlaceShort")}
                          </span>
                        )}
                        {!hasFirst && hasAvg && (
                          <span className="arena-stat-chip">
                            #{(aug.avg_placement ?? 0).toFixed(1)} {t("arena.avgPlaceShort")}
                          </span>
                        )}
                      </div>
                    </div>
                    {aug.desc && <p className="arena-augment-desc">{aug.desc}</p>}
                  </div>
                </div>
              </Tooltip>
            );
          })
        )}
      </div>
    </section>
  );
}
