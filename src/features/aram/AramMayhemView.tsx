import { memo, type KeyboardEvent } from "react";
import "../../styles/filter-controls.css";
import { useTranslation } from "../../i18n";
import { useSubviewTransition } from "../../hooks/useSubviewTransition";
import { AramAugmentEntry, AramChampionRank, AramMode, ChampionBuild, FlashKeyPreference, SpellMetadata } from "../../types";
import { resolveCachedAssetUrl } from "../../utils/assets";
import { FavoriteStarButton } from "../../components/ui/FavoriteControls";
import { SkillOrderPopover } from "../../components/ui/SkillOrderPopover";
import { AramMayhemPanel, AugmentRarityFilter, getChampionTierClass, getChampionTierLabel } from "./aramHelpers";
import { AramMayhemAugmentsPanel } from "./AramMayhemAugmentsPanel";
import { AramMayhemBuildPanel } from "./AramMayhemBuildPanel";
import { AramMayhemChampionsCol } from "./AramMayhemChampionsCol";

interface AramMayhemViewProps {
  currentChampions: AramChampionRank[];
  filteredMayhemChampions: AramChampionRank[];
  isLoadingList: boolean;
  listError: string | null;
  mayhemChampSearch: string;
  onMayhemChampSearchChange: (val: string) => void;
  favoritesOnly?: boolean;
  favoriteChampionIds?: ReadonlySet<number>;
  onToggleFavoritesOnly?: () => void;
  onToggleFavoriteChampion?: (championId: number) => void;
  selectedChampionKey: string | null;
  selectedChampion: AramChampionRank | null;
  onSelectChampion: (key: string) => void;
  onRetryTierList: (mode: AramMode) => void;
  rarityFilter: AugmentRarityFilter;
  onSelectRarityFilter: (rarity: AugmentRarityFilter) => void;
  augmentSearch: string;
  onAugmentSearchChange: (val: string) => void;
  augmentsLoading: boolean;
  augmentsError: string | null;
  currentAugments: AramAugmentEntry[];
  onRetryAugments: () => void;
  activePanel?: AramMayhemPanel;
  onSelectPanel?: (panel: AramMayhemPanel) => void;
  mayhemBuild?: ChampionBuild | null;
  mayhemBuildLoading?: boolean;
  mayhemBuildError?: string | null;
  mayhemOrderedSpells?: SpellMetadata[];
  flashKey?: FlashKeyPreference;
  mayhemSpellPairIndex?: number;
  mayhemBuildIndex?: number;
  onSelectMayhemSpellPair?: (pairIndex: number) => void;
  onSelectMayhemBuild?: (index: number) => void;
  onRetryMayhemBuild?: () => void;
  isTabActive?: boolean;
  motionClassName?: string;
}

const noop = () => {};

export const AramMayhemView = memo(function AramMayhemView({
  currentChampions, filteredMayhemChampions, isLoadingList, listError, mayhemChampSearch,
  onMayhemChampSearchChange, favoritesOnly, favoriteChampionIds, onToggleFavoritesOnly,
  onToggleFavoriteChampion, selectedChampionKey, selectedChampion, onSelectChampion, onRetryTierList,
  rarityFilter, onSelectRarityFilter, augmentSearch, onAugmentSearchChange, augmentsLoading,
  augmentsError, currentAugments, onRetryAugments, activePanel = "augments", onSelectPanel,
  mayhemBuild = null, mayhemBuildLoading = false, mayhemBuildError = null,
  mayhemOrderedSpells = [], flashKey, mayhemSpellPairIndex = 0, mayhemBuildIndex = 0,
  onSelectMayhemSpellPair, onSelectMayhemBuild, onRetryMayhemBuild,
  isTabActive = true, motionClassName,
}: AramMayhemViewProps) {
  const { t } = useTranslation();
  const panelMotionClass = useSubviewTransition(
    activePanel,
    activePanel === "build" ? 1 : 0,
    isTabActive && Boolean(selectedChampionKey),
    "horizontal"
  );

  const handlePanelTabKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight" && e.key !== "Home" && e.key !== "End") return;
    e.preventDefault();
    const next: AramMayhemPanel =
      e.key === "Home" ? "augments" : e.key === "End" ? "build" : activePanel === "augments" ? "build" : "augments";
    onSelectPanel?.(next);
    e.currentTarget.querySelector<HTMLButtonElement>(`[data-testid="mayhem-tab-${next}"]`)?.focus();
  };

  return (
    <div
      className={`tierlist-layout${motionClassName ? ` ${motionClassName}` : ""}`}
      data-testid="aram-mayhem-view"
    >
      <div className="aram-mayhem-grid">
        <AramMayhemChampionsCol
          currentChampions={currentChampions}
          filteredMayhemChampions={filteredMayhemChampions}
          isLoadingList={isLoadingList}
          listError={listError}
          mayhemChampSearch={mayhemChampSearch}
          onMayhemChampSearchChange={onMayhemChampSearchChange}
          favoritesOnly={favoritesOnly}
          favoriteChampionIds={favoriteChampionIds}
          onToggleFavoritesOnly={onToggleFavoritesOnly}
          onToggleFavoriteChampion={onToggleFavoriteChampion}
          selectedChampionKey={selectedChampionKey}
          onSelectChampion={onSelectChampion}
          onRetryTierList={onRetryTierList}
        />

        <section className="card aram-mayhem-col aram-mayhem-augments-col">
          {!selectedChampionKey ? (
            <div className="tierlist-state-box" data-testid="aram-mayhem-empty-augments">
              <span>{t("aram.selectChampPrompt")}</span>
            </div>
          ) : (
            <>
              <div className="aram-panel-header">
                <div className="aram-augments-hero">
                  {selectedChampion && (
                    <div className="dd-icon-frame aram-hero-frame">
                      <img src={resolveCachedAssetUrl(selectedChampion.icon_url)} alt={selectedChampion.name} className="aram-hero-avatar" decoding="async" />
                    </div>
                  )}
                  <div className="aram-hero-meta">
                    <div className="aram-hero-title-row">
                      <h3 className="aram-panel-title">{selectedChampion?.name ?? selectedChampionKey}</h3>
                      {onToggleFavoriteChampion && selectedChampion && (
                        <FavoriteStarButton
                          championName={selectedChampion.name}
                          isFavorite={favoriteChampionIds?.has(selectedChampion.id) ?? false}
                          onToggle={() => onToggleFavoriteChampion(selectedChampion.id)}
                          size="hero"
                          testId="mayhem-hero-favorite-btn"
                        />
                      )}
                    </div>
                    <span className="aram-hero-sub">
                      {activePanel === "build" ? t("aram.mayhemBuildSubtitle") : t("aram.augmentsSubtitle")}
                    </span>
                  </div>
                  {selectedChampion && (
                    <span className={`tier-pill is-auto-width ${getChampionTierClass(selectedChampion.tier)}`}>
                      #{selectedChampion.rank} · {getChampionTierLabel(selectedChampion.tier)}
                    </span>
                  )}
                </div>

                <div className="aram-mayhem-panel-switch-row">
                  <div className="segmented-control aram-mayhem-panel-switch" role="tablist" aria-label={t("aram.mayhemPanelTabsAria")} onKeyDown={handlePanelTabKeyDown}>
                    <button
                      id="mayhem-tab-augments"
                      type="button"
                      role="tab"
                      aria-selected={activePanel === "augments"}
                      aria-controls="mayhem-panel-augments"
                      tabIndex={activePanel === "augments" ? 0 : -1}
                      className={`segment-btn ${activePanel === "augments" ? "active" : ""}`}
                      data-testid="mayhem-tab-augments"
                      onClick={() => onSelectPanel?.("augments")}
                    >
                      {t("aram.mayhemTabAugments")}
                    </button>
                    <button
                      id="mayhem-tab-build"
                      type="button"
                      role="tab"
                      aria-selected={activePanel === "build"}
                      aria-controls="mayhem-panel-build"
                      tabIndex={activePanel === "build" ? 0 : -1}
                      className={`segment-btn ${activePanel === "build" ? "active" : ""}`}
                      data-testid="mayhem-tab-build"
                      onClick={() => onSelectPanel?.("build")}
                    >
                      {t("aram.mayhemTabBuild")}
                    </button>
                  </div>

                  {activePanel === "build" && mayhemBuild?.skill_order && (
                    <SkillOrderPopover
                      skillOrder={mayhemBuild.skill_order}
                      readOnly={true}
                      resetKey={`mayhem-${selectedChampionKey}-${mayhemBuild.active_patch ?? ""}`}
                    />
                  )}
                </div>
              </div>

              <div
                id={`mayhem-panel-${activePanel}`}
                role="tabpanel"
                aria-labelledby={`mayhem-tab-${activePanel}`}
                className={`aram-mayhem-panel-stage${panelMotionClass ? ` ${panelMotionClass}` : ""}`}
              >
                {activePanel === "augments" ? (
                  <AramMayhemAugmentsPanel
                    rarityFilter={rarityFilter}
                    onSelectRarityFilter={onSelectRarityFilter}
                    augmentSearch={augmentSearch}
                    onAugmentSearchChange={onAugmentSearchChange}
                    augmentsLoading={augmentsLoading}
                    augmentsError={augmentsError}
                    currentAugments={currentAugments}
                    onRetryAugments={onRetryAugments}
                  />
                ) : (
                  <AramMayhemBuildPanel
                    championName={selectedChampion?.name ?? selectedChampionKey}
                    build={mayhemBuild}
                    loading={mayhemBuildLoading}
                    error={mayhemBuildError}
                    orderedSpells={mayhemOrderedSpells}
                    flashKey={flashKey}
                    selectedSpellPairIndex={mayhemSpellPairIndex}
                    selectedBuildIndex={mayhemBuildIndex}
                    onSelectSpellPair={onSelectMayhemSpellPair}
                    onSelectBuild={onSelectMayhemBuild ?? noop}
                    onRetryBuild={onRetryMayhemBuild ?? noop}
                  />
                )}
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
});
