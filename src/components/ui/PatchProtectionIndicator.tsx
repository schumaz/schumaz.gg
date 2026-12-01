import { useId, useState } from "react";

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
  const [showTooltip, setShowTooltip] = useState(false);
  const instanceId = useId();
  const tooltipTestId = `${idPrefix}patch-protection-tooltip`;
  const tooltipId = `${tooltipTestId}-${instanceId}`;

  return (
    <div
      className="patch-protection-wrap"
      onMouseEnter={() => setShowTooltip(true)}
      onMouseLeave={() => setShowTooltip(false)}
    >
      <span
        role="img"
        tabIndex={0}
        className="patch-protection-indicator"
        data-testid={`${idPrefix}patch-protection-indicator`}
        aria-label={tooltipText}
        aria-describedby={showTooltip ? tooltipId : undefined}
        onFocus={() => setShowTooltip(true)}
        onBlur={() => setShowTooltip(false)}
      >
        !
      </span>
      {remainingHoursShort && (
        <span className="patch-protection-hours" data-testid={`${idPrefix}patch-protection-hours`}>
          {remainingHoursShort}
        </span>
      )}
      {showTooltip && (
        <div
          id={tooltipId}
          role="tooltip"
          className="patch-protection-tooltip"
          data-testid={tooltipTestId}
        >
          {tooltipText}
        </div>
      )}
    </div>
  );
}
