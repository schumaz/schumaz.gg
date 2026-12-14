import { memo } from "react";
import { useTranslation } from "../../i18n";
import { ChampionBuild, FlashKeyPreference, SpellMetadata } from "../../types";
import { ItemBlocks } from "../../components/ui/ItemBlocks";
import { LoadingDots } from "../../components/ui/LoadingIndicators";
import { SpellsBar } from "../../components/ui/SpellsBar";

interface AramMayhemBuildPanelProps {
  championName: string;
  build: ChampionBuild | null;
  loading: boolean;
  error: string | null;
  orderedSpells: SpellMetadata[];
  flashKey?: FlashKeyPreference;
  selectedSpellPairIndex?: number;
  selectedBuildIndex: number;
  onSelectSpellPair?: (pairIndex: number) => void;
  onSelectBuild: (index: number) => void;
  onRetryBuild: () => void;
}

/**
 * Read-only ARAM Mayhem build consultation panel showing Summoner Spells and the 5 item blocks.
 */
export const AramMayhemBuildPanel = memo(function AramMayhemBuildPanel({
  championName,
  build,
  loading,
  error,
  orderedSpells,
  flashKey,
  selectedSpellPairIndex = 0,
  selectedBuildIndex,
  onSelectSpellPair,
  onSelectBuild,
  onRetryBuild,
}: AramMayhemBuildPanelProps) {
  const { t } = useTranslation();

  return (
    <div className="aram-mayhem-build-body" data-testid="aram-mayhem-build-panel">
      {loading && !build ? (
        <div className="tierlist-state-box" data-testid="aram-mayhem-build-loading">
          <div className="loading-status-line">
            <div className="spinner" />
            <span>{t("aram.loadingMayhemBuild", { name: championName })}</span>
            <LoadingDots size="sm" testId="aram-mayhem-build-loading-dots" />
          </div>
        </div>
      ) : error && !build ? (
        <div className="tierlist-state-box">
          <span className="tierlist-error-text">{error}</span>
          <button type="button" className="tierlist-retry-btn" onClick={onRetryBuild}>
            {t("common.retry")}
          </button>
        </div>
      ) : build ? (
        <>
          <SpellsBar
            orderedSpells={orderedSpells}
            spellOptions={build.spell_options}
            selectedSpellPairIndex={selectedSpellPairIndex}
            flashKey={flashKey}
            onSelectSpellPair={onSelectSpellPair}
            readOnly={true}
          />
          <ItemBlocks
            build={build}
            selectedBuildIndex={selectedBuildIndex}
            onSelectBuild={onSelectBuild}
            readOnly={true}
          />
        </>
      ) : null}
    </div>
  );
});
