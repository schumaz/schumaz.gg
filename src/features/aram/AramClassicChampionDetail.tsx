import { memo } from "react";
import { useTranslation } from "../../i18n";
import {
  AramChampionRank,
  ChampionBuild,
  FlashKeyPreference,
  SpellMetadata,
} from "../../types";
import { resolveCachedAssetUrl } from "../../utils/assets";
import { FavoriteStarButton } from "../../components/ui/FavoriteControls";
import { FiltersHeader } from "../../components/ui/FiltersHeader";
import { InlineErrorAlert } from "../../components/ui/InlineErrorAlert";
import { ItemBlocks } from "../../components/ui/ItemBlocks";
import { LoadingDots } from "../../components/ui/LoadingIndicators";
import { RuneTree } from "../../components/ui/RuneTree";
import { SpellsBar } from "../../components/ui/SpellsBar";

interface AramClassicChampionDetailProps {
  selectedChampion: AramChampionRank;
  championBuild: ChampionBuild | null;
  buildLoading: boolean;
  buildError: string | null;
  detailStatusTag: string;
  orderedSpells: SpellMetadata[];
  flashKey?: FlashKeyPreference;
  selectedSpellPairIndex?: number;
  selectedRunePageIndex: number;
  selectedBuildIndex: number;
  onDetailFilterChange: (
    filterType: "position" | "tier" | "region" | "patch",
    value: string
  ) => void;
  onBackToTierList: () => void;
  onRetryBuild: () => void;
  onSelectSpellPair?: (pairIndex: number) => void;
  onSelectRunePage: (pageIndex: number) => void;
  onSelectBuild: (index: number) => void;
  isFavorite?: boolean;
  onToggleFavorite?: () => void;
  motionClassName?: string;
}

/**
 * Read-only Classic ARAM champion build detail screen reusing FiltersHeader,
 * SkillOrderPopover/Card, RuneTree, SpellsBar, and ItemBlocks.
 */
export const AramClassicChampionDetail = memo(function AramClassicChampionDetail({
  selectedChampion,
  championBuild,
  buildLoading,
  buildError,
  detailStatusTag,
  orderedSpells,
  flashKey,
  selectedSpellPairIndex = 0,
  selectedRunePageIndex,
  selectedBuildIndex,
  onDetailFilterChange,
  onBackToTierList,
  onRetryBuild,
  onSelectSpellPair,
  onSelectRunePage,
  onSelectBuild,
  isFavorite = false,
  onToggleFavorite,
  motionClassName,
}: AramClassicChampionDetailProps) {
  const { t } = useTranslation();

  return (
    <div
      className={`tierlist-detail-layout${motionClassName ? ` ${motionClassName}` : ""}`}
      data-testid="aram-classic-champion-detail"
    >
      {championBuild ? (
        <div className="dashboard-layout">
          <FiltersHeader
            build={championBuild}
            champSelect={null}
            loading={buildLoading}
            onFilterChange={onDetailFilterChange}
            onBackToTierList={onBackToTierList}
            backButtonTitle={t("filters.backToAramTierListTitle")}
            statusTagText={detailStatusTag}
            queueModeLabel={t("filters.queueAram")}
            isAramMode={true}
            readOnly={true}
            isFavorite={isFavorite}
            onToggleFavorite={onToggleFavorite}
          />

          <InlineErrorAlert
            message={buildError}
            onRetry={onRetryBuild}
            retryDisabled={buildLoading}
            testId="aram-classic-inline-error"
          />

          <div className="dashboard-split-grid">
            <div className="dashboard-col dashboard-col-left">
              <RuneTree
                build={championBuild}
                selectedRunePageIndex={selectedRunePageIndex}
                onSelectRunePage={onSelectRunePage}
                readOnly={true}
              />

              <SpellsBar
                orderedSpells={orderedSpells}
                spellOptions={championBuild.spell_options}
                selectedSpellPairIndex={selectedSpellPairIndex}
                flashKey={flashKey}
                onSelectSpellPair={onSelectSpellPair}
                readOnly={true}
              />
            </div>

            <div className="dashboard-col dashboard-col-right">
              <ItemBlocks
                build={championBuild}
                selectedBuildIndex={selectedBuildIndex}
                onSelectBuild={onSelectBuild}
                readOnly={true}
              />
            </div>
          </div>
        </div>
      ) : (
        <div className="card tierlist-detail-state-card">
          <div className="tierlist-detail-fallback-top">
            <button
              type="button"
              className="tierlist-back-btn"
              data-testid="aram-back-btn"
              onClick={onBackToTierList}
              title={t("filters.backToAramTierListTitle")}
            >
              <svg
                viewBox="0 0 24 24"
                width="16"
                height="16"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <polyline points="15 18 9 12 15 6" />
              </svg>
              <span>{t("common.back")}</span>
            </button>
            <div className="tierlist-detail-champ-summary">
              <div className="dd-icon-frame tierlist-champ-frame">
                <img
                  src={resolveCachedAssetUrl(selectedChampion.icon_url)}
                  alt={selectedChampion.name}
                  className="tierlist-champ-avatar"
                  decoding="async"
                />
              </div>
              <span className="tierlist-detail-champ-name">{selectedChampion.name}</span>
              {onToggleFavorite && (
                <FavoriteStarButton
                  championName={selectedChampion.name}
                  isFavorite={isFavorite}
                  onToggle={onToggleFavorite}
                  size="hero"
                  testId="champ-detail-favorite-btn"
                />
              )}
            </div>
          </div>

          {buildError ? (
            <div className="tierlist-state-box">
              <span className="tierlist-error-text">{buildError}</span>
              <button type="button" className="tierlist-retry-btn" onClick={onRetryBuild}>
                {t("common.retry")}
              </button>
            </div>
          ) : (
            <div className="tierlist-state-box" data-testid="aram-classic-build-loading">
              <div className="loading-status-line">
                <div className="spinner" />
                <span>{t("aram.loadingBuild", { name: selectedChampion.name })}</span>
                <LoadingDots size="sm" testId="aram-classic-build-loading-dots" />
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
});
