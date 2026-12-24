import { useId, useMemo } from "react";
import { useTranslation } from "../../i18n";
import { BuildInjected, ChampionBuild, ChampionMasteryInfo, ChampSelectedPayload } from "../../types";
import { ChampHeroTop, resolveChampHeroQueueLabel } from "./ChampHeroTop";
import type { AutoInjectPreferences } from "./InjectionStatusPills";
import { FilterDropdown } from "./FilterDropdown";
import { LoadingBar } from "./LoadingIndicators";
import { LobbySlotsBar } from "./LobbySlotsBar";
import { getPositionOptions, getRegionOptions, getTierOptions } from "./filterOptions";
import { LaneMatchupsPopover } from "./LaneMatchupsPopover";
import { PatchProtectionIndicator } from "./PatchProtectionIndicator";
import { computePatchUiMeta } from "./patchUiMeta";
import { isAramBuildContextMode, isArenaBuildContext } from "./queueContext";
import { SkillOrderPopover } from "./SkillOrderPopover";

export * from "./filterOptions";
export * from "./patchUiMeta";

interface FiltersHeaderProps {
  build: ChampionBuild;
  champSelect: ChampSelectedPayload | null;
  loading: boolean;
  onFilterChange: (filterType: "position" | "tier" | "region" | "patch", value: string) => void;
  onBackToTierList?: () => void;
  backButtonTitle?: string;
  statusTagText?: string;
  queueModeLabel?: string;
  isAramMode?: boolean;
  readOnly?: boolean;
  onSelectMatchupChampion?: (championId: number) => void;
  onSelectLobbySlot?: (slotIndex: number) => void;
  injectionReport?: BuildInjected | null;
  autoInjectPrefs?: AutoInjectPreferences;
  hideSpellsInjectionPill?: boolean;
  championMastery?: ChampionMasteryInfo | null;
  isFavorite?: boolean;
  onToggleFavorite?: () => void;
}

export function FiltersHeader({
  build,
  champSelect,
  loading,
  onFilterChange,
  onBackToTierList,
  backButtonTitle,
  statusTagText,
  queueModeLabel,
  isAramMode = false,
  readOnly = false,
  onSelectMatchupChampion,
  onSelectLobbySlot,
  injectionReport,
  autoInjectPrefs,
  hideSpellsInjectionPill = false,
  championMastery = null,
  isFavorite = false,
  onToggleFavorite,
}: FiltersHeaderProps) {
  const { t } = useTranslation();
  const baseId = useId();
  const tierId = `${baseId}-filter-tier`;
  const tierLabelId = `${tierId}-label`;
  const positionId = `${baseId}-filter-position`;
  const positionLabelId = `${positionId}-label`;
  const regionId = `${baseId}-filter-region`;
  const regionLabelId = `${regionId}-label`;
  const patchId = `${baseId}-filter-patch`;
  const patchLabelId = `${patchId}-label`;

  const isArena = isArenaBuildContext(build, champSelect);
  const isAram = isAramMode || isAramBuildContextMode(build, champSelect);
  const tierOptions = useMemo(() => getTierOptions(t), [t]);
  const positionOptions = useMemo(() => getPositionOptions(t), [t]);
  const regionOptions = useMemo(() => getRegionOptions(t), [t]);

  const { patchOptions, patchDropdownOptions, isPatchProtectionActive, remainingHoursShort, protectionTooltipText } =
    useMemo(
      () =>
        computePatchUiMeta({
          activePatch: build?.active_patch,
          availablePatches: build?.available_patches,
          patchFallbackApplied: build?.patch_fallback_applied,
          remainingHours: build?.patch_protection_remaining_hours,
          t,
        }),
      [
        build?.active_patch,
        build?.available_patches,
        build?.patch_fallback_applied,
        build?.patch_protection_remaining_hours,
        t,
      ]
    );

  const resolvedTagText =
    statusTagText ??
    (champSelect?.is_lobby_preselect
      ? t("filters.lobbyPreselectTag")
      : champSelect?.locked_in
      ? t("filters.lockedIn")
      : t("filters.hovering"));
  const resolvedTagClass = statusTagText
    ? "tag hovering"
    : `tag ${champSelect?.locked_in || champSelect?.is_lobby_preselect ? "locked" : "hovering"}`;
  const resolvedQueueLabel = resolveChampHeroQueueLabel(t, isArena, champSelect, queueModeLabel);

  const activeLaneValue = (build.active_position || "").trim().toLowerCase();
  const activeLaneLabel =
    positionOptions.find((opt) => opt.value === activeLaneValue)?.label ?? undefined;
  const resetKey = `${build.champion_id}-${build.active_position ?? ""}-${build.active_patch ?? ""}-${build.active_tier ?? ""}-${build.active_region ?? ""}`;

  return (
    <section className="card champ-hero-card" data-testid="champ-hero">
      <LoadingBar active={loading} testId="filters-loading-bar" />

      <ChampHeroTop
        build={build}
        isArena={isArena}
        resolvedTagClass={resolvedTagClass}
        resolvedTagText={resolvedTagText}
        resolvedQueueLabel={resolvedQueueLabel}
        isPatchProtectionActive={isPatchProtectionActive}
        remainingHoursShort={remainingHoursShort}
        protectionTooltipText={protectionTooltipText}
        onBackToTierList={onBackToTierList}
        backButtonTitle={backButtonTitle}
        injectionReport={readOnly ? null : injectionReport}
        autoInjectPrefs={autoInjectPrefs}
        hideSpellsInjectionPill={hideSpellsInjectionPill}
        showTierPill={!statusTagText?.trim()}
        championMastery={championMastery}
        isFavorite={isFavorite}
        onToggleFavorite={onToggleFavorite}
      />

      {champSelect?.is_lobby_preselect && (champSelect.lobby_slots?.length ?? 0) > 0 && (
        <LobbySlotsBar
          slots={champSelect.lobby_slots ?? []}
          activeSlotIndex={champSelect.active_slot_index}
          disabled={loading}
          onSelectSlot={onSelectLobbySlot}
        />
      )}

      <div className="champ-filters-bar" data-testid="champ-filters-bar">
        {!isArena && (
          <div className="filter-group">
            <label id={tierLabelId} htmlFor={tierId} className="filter-label">
              {t("filters.eloLabel")}
            </label>
            <FilterDropdown
              id={tierId}
              labelId={tierLabelId}
              testId="filter-tier"
              value={build.active_tier || (isAram ? "all" : "emerald_plus")}
              options={tierOptions}
              disabled={loading}
              onChange={(val) => onFilterChange("tier", val)}
            />
          </div>
        )}

        {!isAram && !isArena && (
          <div className="filter-group">
            <label id={positionLabelId} htmlFor={positionId} className="filter-label">
              {t("filters.laneLabel")}
            </label>
            <FilterDropdown
              id={positionId}
              labelId={positionLabelId}
              testId="filter-position"
              value={build.active_position || "mid"}
              options={positionOptions}
              disabled={loading}
              onChange={(val) => onFilterChange("position", val)}
            />
          </div>
        )}

        {!isArena && (
          <div className="filter-group">
            <label id={regionLabelId} htmlFor={regionId} className="filter-label">
              {t("filters.regionLabel")}
            </label>
            <FilterDropdown
              id={regionId}
              labelId={regionLabelId}
              testId="filter-region"
              value={build.active_region || "global"}
              options={regionOptions}
              disabled={loading}
              onChange={(val) => onFilterChange("region", val)}
            />
          </div>
        )}

        <div className="filter-group filter-group-patch">
          <label id={patchLabelId} htmlFor={patchId} className="filter-label">
            {t("filters.patchLabel")}
          </label>
          <FilterDropdown
            id={patchId}
            labelId={patchLabelId}
            testId="filter-patch"
            value={build.active_patch || patchOptions[0] || ""}
            options={patchDropdownOptions}
            disabled={loading}
            onChange={(val) => onFilterChange("patch", val)}
          />

          {isPatchProtectionActive && (
            <PatchProtectionIndicator
              remainingHoursShort={remainingHoursShort}
              tooltipText={protectionTooltipText}
            />
          )}
        </div>

        <div className="champ-filters-actions">
          {!isArena && !isAram && build.lane_matchups && (
            <LaneMatchupsPopover
              matchups={build.lane_matchups}
              championName={build.champion_name}
              laneLabel={activeLaneLabel}
              onSelectChampion={onSelectMatchupChampion}
              resetKey={resetKey}
            />
          )}

          {!isArena && build.skill_order && (
            <SkillOrderPopover
              skillOrder={build.skill_order}
              readOnly={readOnly}
              resetKey={`${build.champion_id}-${build.active_position ?? ""}-${build.active_patch ?? ""}`}
            />
          )}
        </div>
      </div>
    </section>
  );
}
