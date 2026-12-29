import { memo, useMemo } from "react";
import "../../styles/TierListPillsStates.css";
import "./ChampSelect.css";
import { useSubviewTransition } from "../../hooks/useSubviewTransition";
import {
  BuildInjected,
  ChampionBuild,
  ChampionMasteryInfo,
  ChampSelectedPayload,
  FlashKeyPreference,
  SpellMetadata,
  SummonerInfo,
} from "../../types";
import { ArenaAugmentsCard } from "../../components/ui/ArenaAugmentsCard";
import { ArenaSynergiesCard } from "../../components/ui/ArenaSynergiesCard";
import { FiltersHeader } from "../../components/ui/FiltersHeader";
import { InlineErrorAlert } from "../../components/ui/InlineErrorAlert";
import { ItemBlocks } from "../../components/ui/ItemBlocks";
import { RuneTree } from "../../components/ui/RuneTree";
import { SpellsBar } from "../../components/ui/SpellsBar";
import { isArenaBuildContext } from "../../components/ui/queueContext";
import { IdleState } from "./IdleState";
import { isSpellsLockedPhase } from "./lcuEventListeners";

interface ChampSelectTabProps {
  isActive: boolean;
  build: ChampionBuild | null;
  champSelect: ChampSelectedPayload | null;
  summoner: SummonerInfo | null;
  gameflowPhase?: string;
  loading: boolean;
  errorMsg: string | null;
  orderedSpells: SpellMetadata[];
  flashKey: FlashKeyPreference;
  selectedSpellPairIndex: number;
  selectedRunePageIndex: number;
  selectedBuildIndex: number;
  injectionReport?: BuildInjected | null;
  autoInjectRunes?: boolean;
  autoInjectSpells?: boolean;
  autoInjectItems?: boolean;
  onFilterChange: (
    filterType: "position" | "tier" | "region" | "patch",
    value: string
  ) => void;
  onSelectRunePage: (pageIndex: number) => void;
  onInvertSpells: () => void;
  onSelectSpellPair: (pairIndex: number) => void;
  onSelectBuild: (index: number) => void;
  onSelectLobbySlot?: (slotIndex: number) => void;
  championMastery?: ChampionMasteryInfo | null;
  isFavorite?: boolean;
  onToggleFavorite?: () => void;
}

export const ChampSelectTab = memo(function ChampSelectTab({
  isActive,
  build,
  champSelect,
  summoner,
  gameflowPhase = "",
  loading,
  errorMsg,
  orderedSpells,
  flashKey,
  selectedSpellPairIndex,
  selectedRunePageIndex,
  selectedBuildIndex,
  injectionReport = null,
  autoInjectRunes = true,
  autoInjectSpells = true,
  autoInjectItems = true,
  onFilterChange,
  onSelectRunePage,
  onInvertSpells,
  onSelectSpellPair,
  onSelectBuild,
  onSelectLobbySlot,
  championMastery = null,
  isFavorite = false,
  onToggleFavorite,
}: ChampSelectTabProps) {
  const isArena = isArenaBuildContext(build, champSelect);
  const isSpellsLocked = isSpellsLockedPhase(gameflowPhase, champSelect?.is_lobby_preselect);
  const isSpellsReadOnly = isSpellsLocked || build?.supports_spells === false;
  const hideSpellsInjectionPill = Boolean(
    champSelect?.is_lobby_preselect &&
      isSpellsLocked &&
      injectionReport &&
      !injectionReport.spells_injected
  );
  const autoInjectPrefs = useMemo(
    () => ({ runes: autoInjectRunes, spells: autoInjectSpells, items: autoInjectItems }),
    [autoInjectRunes, autoInjectSpells, autoInjectItems]
  );
  const subviewMotionClass = useSubviewTransition(
    build ? "dashboard" : "idle",
    build ? 1 : 0,
    isActive,
    "depth"
  );

  return (
    <div
      className={`tab-content ${isActive ? "active-tab" : "inactive-tab"}`}
      data-tab="runes"
      data-testid="view-runes"
      aria-hidden={!isActive}
    >
      {build ? (
        <div className={`dashboard-layout${subviewMotionClass ? ` ${subviewMotionClass}` : ""}`}>
          <FiltersHeader
            build={build}
            champSelect={champSelect}
            loading={loading}
            onFilterChange={onFilterChange}
            onSelectLobbySlot={onSelectLobbySlot}
            injectionReport={injectionReport}
            autoInjectPrefs={autoInjectPrefs}
            hideSpellsInjectionPill={hideSpellsInjectionPill}
            championMastery={championMastery}
            isFavorite={isFavorite}
            onToggleFavorite={onToggleFavorite}
          />

          <InlineErrorAlert message={errorMsg} testId="champ-select-inline-error" />

          <div className={`dashboard-split-grid ${isArena ? "is-arena-grid" : ""}`}>
            <div className={`dashboard-col dashboard-col-left ${isArena ? "is-arena-col" : ""}`}>
              {isArena ? (
                <>
                  <ArenaAugmentsCard
                    augments={build.arena_augments ?? []}
                    showModeNotice={true}
                  />
                  <ArenaSynergiesCard synergies={build.arena_synergies ?? []} />
                </>
              ) : (
                <>
                  <RuneTree
                    build={build}
                    selectedRunePageIndex={selectedRunePageIndex}
                    onSelectRunePage={onSelectRunePage}
                  />

                  <SpellsBar
                    orderedSpells={orderedSpells}
                    spellOptions={build.spell_options}
                    selectedSpellPairIndex={selectedSpellPairIndex}
                    flashKey={flashKey}
                    onInvertSpells={isSpellsReadOnly ? undefined : onInvertSpells}
                    onSelectSpellPair={isSpellsReadOnly ? undefined : onSelectSpellPair}
                    readOnly={isSpellsReadOnly}
                  />
                </>
              )}
            </div>

            <div className="dashboard-col dashboard-col-right">
              <ItemBlocks
                build={build}
                selectedBuildIndex={selectedBuildIndex}
                onSelectBuild={onSelectBuild}
              />
            </div>
          </div>
        </div>
      ) : (
        <IdleState
          summoner={summoner}
          errorMsg={errorMsg}
          champSelect={champSelect}
          loading={loading}
          motionClassName={subviewMotionClass}
        />
      )}
    </div>
  );
});
