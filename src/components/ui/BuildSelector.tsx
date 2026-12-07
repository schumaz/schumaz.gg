import { Fragment } from "react";
import { UnifiedBuildOption } from "../../types";
import { useTranslation } from "../../i18n";
import { resolveCachedAssetUrl } from "../../utils/assets";
import { ItemMetadataMap, ItemTooltipContent, lookupItemMetadata } from "./BuildTooltips";
import { Tooltip } from "./Tooltip";
import { computeWinRate, getWinRateToneClass } from "./winRate";

interface BuildSelectorProps {
  buildOptions?: UnifiedBuildOption[];
  selectedBuildIndex: number;
  onSelectBuild: (index: number) => void;
  itemMetadata?: ItemMetadataMap;
}

export function BuildSelector({
  buildOptions,
  selectedBuildIndex,
  onSelectBuild,
  itemMetadata,
}: BuildSelectorProps) {
  const { t, formatNumber, formatCompactNumber } = useTranslation();

  if (!buildOptions || buildOptions.length <= 1) return null;

  const resolveOptionName = (rawName: string, idx: number): string => {
    if (idx === 0) {
      return t("items.build1MostPopular");
    }
    const trimmed = rawName.trim();
    if (!trimmed || /^Build\s+\d+$/i.test(trimmed)) {
      return t("items.buildOptionNumber", { num: idx + 1 });
    }
    return trimmed;
  };

  return (
    <div className="unified-build-selector" data-testid="unified-build-selector">
      <div
        className="unified-build-pills"
        style={{
          gridTemplateColumns: `repeat(${Math.min(buildOptions.length, 3)}, minmax(0, 1fr))`,
        }}
      >
        {buildOptions.map((opt, optIdx) => {
          const isSelected = selectedBuildIndex === optIdx;
          const displayName = resolveOptionName(opt.name, optIdx);
          const pickLabel =
            typeof opt.pick_rate === "number" && opt.pick_rate > 0
              ? `${opt.pick_rate.toFixed(1)}%`
              : opt.play > 0
              ? formatCompactNumber(opt.play)
              : null;
          const winRate = computeWinRate(opt.win, opt.play);
          const winRateLabel =
            winRate !== null ? t("common.winRateShort", { rate: winRate.toFixed(1) }) : null;
          const wrToneClass = getWinRateToneClass(winRate);
          const gamesPart =
            opt.play > 0
              ? `${formatNumber(opt.play)} ${t(
                  opt.play === 1 ? "common.gamesSingular" : "common.gamesPlural"
                )}`
              : null;
          const detailParts = [winRateLabel, gamesPart].filter(Boolean);
          const ariaSummary = `${displayName}${
            detailParts.length > 0 ? ` · ${detailParts.join(" · ")}` : ""
          }${typeof opt.pick_rate === "number" ? ` (${opt.pick_rate.toFixed(1)}%)` : ""}`;

          return (
            <button
              key={`build-opt-${optIdx}`}
              type="button"
              className={`unified-build-pill ${isSelected ? "active" : ""}`}
              data-testid={`build-opt-btn-${optIdx}`}
              onClick={() => onSelectBuild(optIdx)}
              aria-label={ariaSummary}
              aria-pressed={isSelected}
            >
              <div className="build-pill-top" title={ariaSummary}>
                <span className="build-pill-name">{displayName}</span>
                {pickLabel && <span className="build-pill-stat">{pickLabel}</span>}
              </div>

              <div className="build-pill-bottom">
                <div className="build-pill-icons">
                  {opt.core_item_icon_urls?.map((iconUrl, iconIdx) => {
                    const itemId = opt.core_item_ids[iconIdx] ?? 0;
                    const itemMeta = lookupItemMetadata(itemMetadata, itemId);
                    const itemAlt = itemMeta?.name || t("common.itemAlt", { id: itemId });
                    return (
                      <Fragment key={`core-icon-${optIdx}-${iconIdx}`}>
                        {iconIdx > 0 && (
                          <span className="build-pill-icon-sep" aria-hidden="true">
                            ›
                          </span>
                        )}
                        <Tooltip
                          content={() => <ItemTooltipContent itemId={itemId} metadata={itemMeta} />}
                          focusable={false}
                        >
                          <span className="dd-icon-frame build-pill-mini-frame">
                            <img
                              src={resolveCachedAssetUrl(iconUrl)}
                              alt={itemAlt}
                              className="build-pill-mini-icon"
                              decoding="async"
                              onError={(e) => {
                                (e.target as HTMLElement).style.display = "none";
                              }}
                            />
                          </span>
                        </Tooltip>
                      </Fragment>
                    );
                  })}
                </div>
                {winRateLabel && (
                  <span className={`build-pill-wr ${wrToneClass}`.trim()}>{winRateLabel}</span>
                )}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
