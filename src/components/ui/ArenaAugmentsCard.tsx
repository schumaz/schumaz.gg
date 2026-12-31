import { useMemo, useState } from "react";
import type { ArenaAugmentEntry } from "../../types";
import { useTranslation } from "../../i18n";
import { resolveCachedAssetUrl } from "../../utils/assets";
import {
  AugmentRarityFilter,
  getAugmentRarityFilterOptions,
  getAugmentRarityMeta,
} from "../../utils/augmentRarity";
import { normalizeChampionSearch } from "../../utils/championSearch";
import { FallbackImage } from "./FallbackImage";
import { AugmentTooltipContent } from "./MatchTooltips";
import { SearchInput } from "./SearchInput";
import { Tooltip } from "./Tooltip";
import "../../styles/filter-controls.css";
import "./ArenaPanel.css";

export type ArenaAugmentRarityFilter = AugmentRarityFilter;

export interface ArenaAugmentsCardProps {
  augments: ArenaAugmentEntry[];
  showModeNotice?: boolean;
  initialRarityFilter?: ArenaAugmentRarityFilter;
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

  const rarityOptions = useMemo(() => getAugmentRarityFilterOptions(t, "arena"), [t]);

  const visibleAugments = useMemo(() => {
    const query = normalizeChampionSearch(augmentSearch);
    return augments.filter((aug) => {
      if (rarityFilter !== "all" && aug.rarity !== rarityFilter) return false;
      if (query && !normalizeChampionSearch(aug.name).includes(query)) return false;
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
                aria-pressed={rarityFilter === opt.id}
                data-testid={`arena-rarity-btn-${opt.id}`}
                onClick={() => setRarityFilter(opt.id)}
              >
                {opt.dot && <span className={`augment-rarity-dot ${opt.dot}`} />}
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
            const rarityMeta = getAugmentRarityMeta(aug.rarity, t, "arena") ?? {
              className: "rarity-neutral",
              label: "",
            };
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
                content={() => (
                  <AugmentTooltipContent
                    augmentId={aug.id}
                    metadata={aug}
                    subtitle={tooltipSubtitle || undefined}
                  />
                )}
                triggerClassName="ui-tooltip-trigger-block"
                ariaLabel={aug.name}
                tooltipTestId={`arena-augment-tooltip-${aug.id}`}
              >
                <div
                  className="arena-augment-row"
                  data-testid={`arena-augment-${aug.id}`}
                >
                  <div className={`arena-augment-icon-frame ${rarityMeta.className}`}>
                    <FallbackImage
                      src={aug.icon_url ? resolveCachedAssetUrl(aug.icon_url) : null}
                      alt={aug.name}
                      className="arena-augment-icon"
                      loading="lazy"
                      decoding="async"
                      fallback={
                        <span className="arena-icon-fallback">
                          {aug.name.slice(0, 2).toUpperCase()}
                        </span>
                      }
                    />
                  </div>

                  <div className="arena-augment-info">
                    <div className="arena-augment-top">
                      <strong className="arena-augment-name">{aug.name}</strong>
                      {rarityMeta.label && (
                        <span className={`augment-rarity-tag ${rarityMeta.className}`}>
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
