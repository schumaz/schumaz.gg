import { Tooltip } from "./Tooltip";
import "./PatchProtectionIndicator.css";

interface PatchProtectionIndicatorProps {
  remainingHoursShort: string | null;
  tooltipText: string;
  idPrefix?: string;
}

/**
 * Displays the active 48h patch volume protection indicator with hover/focus tooltip.
 */
export function PatchProtectionIndicator({
  remainingHoursShort,
  tooltipText,
  idPrefix = "",
}: PatchProtectionIndicatorProps) {
  return (
    <div className="patch-protection-wrap">
      <Tooltip
        content={tooltipText}
        preferredPlacement="bottom"
        triggerClassName="patch-protection-indicator"
        triggerRole="img"
        triggerTestId={`${idPrefix}patch-protection-indicator`}
        ariaLabel={tooltipText}
        tooltipTestId={`${idPrefix}patch-protection-tooltip`}
      >
        !
      </Tooltip>
      {remainingHoursShort && (
        <span className="patch-protection-hours" data-testid={`${idPrefix}patch-protection-hours`}>
          {remainingHoursShort}
        </span>
      )}
    </div>
  );
}
