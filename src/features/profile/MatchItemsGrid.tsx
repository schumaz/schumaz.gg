import { memo } from "react";
import { useTranslation } from "../../i18n";
import { resolveCachedAssetUrl } from "../../utils/assets";
import { ItemMetadataMap, ItemTooltipContent, lookupItemMetadata } from "../../components/ui/BuildTooltips";
import { Tooltip } from "../../components/ui/Tooltip";

interface MatchItemsGridProps {
  itemIds: number[];
  itemIconUrls: string[];
  trinketId?: number;
  trinketIconUrl?: string;
  itemMetadata?: ItemMetadataMap;
  /** `"grid"` renders the 2x3 match-row layout with a dedicated trinket column; `"strip"` renders a single scoreboard row. */
  layout?: "grid" | "strip";
  showTrinket?: boolean;
  focusableTooltips?: boolean;
}

/**
 * Shared 6-slot items + optional trinket renderer used in both match history rows (`layout="grid"`)
 * and scoreboard tables (`layout="strip"`). Defaults to non-focusable tooltips in `"grid"` mode
 * so it remains valid inside the expandable `<button>` row.
 */
export const MatchItemsGrid = memo(function MatchItemsGrid({
  itemIds,
  itemIconUrls,
  trinketId = 0,
  trinketIconUrl = "",
  itemMetadata,
  layout = "grid",
  showTrinket = true,
  focusableTooltips = layout === "strip",
}: MatchItemsGridProps) {
  const { t } = useTranslation();
  const hasTrinket = trinketId > 0 && Boolean(trinketIconUrl);
  const trinketMeta = hasTrinket ? lookupItemMetadata(itemMetadata, trinketId) : undefined;
  const trinketAlt = trinketMeta?.name || t("profile.trinketAria");

  const itemSlots = Array.from({ length: 6 }).map((_, slotIdx) => {
    const iconUrl = itemIconUrls[slotIdx] || "";
    const itemId = itemIds[slotIdx] || 0;
    if (itemId <= 0 || !iconUrl) {
      return (
        <div key={slotIdx} className="match-item-slot">
          <span className="match-item-empty" />
        </div>
      );
    }

    const itemMeta = lookupItemMetadata(itemMetadata, itemId);
    const itemAlt = itemMeta?.name || t("common.itemAlt", { id: itemId });
    return (
      <Tooltip
        key={slotIdx}
        content={() => <ItemTooltipContent itemId={itemId} metadata={itemMeta} />}
        triggerClassName="ui-tooltip-trigger-fill"
        focusable={focusableTooltips}
      >
        <div className="match-item-slot">
          <img
            src={resolveCachedAssetUrl(iconUrl)}
            alt={itemAlt}
            className="match-item-img"
            loading="lazy"
            decoding="async"
          />
        </div>
      </Tooltip>
    );
  });

  const trinketSlot = hasTrinket ? (
    <Tooltip
      content={() => <ItemTooltipContent itemId={trinketId} metadata={trinketMeta} />}
      triggerClassName="ui-tooltip-trigger-fill"
      focusable={focusableTooltips}
    >
      <div className="match-trinket-slot">
        <img
          src={resolveCachedAssetUrl(trinketIconUrl)}
          alt={trinketAlt}
          className="match-item-img"
          loading="lazy"
          decoding="async"
        />
      </div>
    </Tooltip>
  ) : (
    <div className="match-trinket-slot">
      <span className="match-item-empty" />
    </div>
  );

  if (layout === "strip") {
    return (
      <div className="sb-items-strip">
        {itemSlots}
        {showTrinket && trinketSlot}
      </div>
    );
  }

  return (
    <div className="match-items-wrap">
      <div className="match-items-grid" aria-label={t("profile.finalItemsAria")}>
        {itemSlots}
      </div>

      {showTrinket && (
        <div
          className="match-trinket-col"
          data-testid="match-trinket-slot"
          aria-label={t("profile.trinketAria")}
        >
          {trinketSlot}
        </div>
      )}
    </div>
  );
});
