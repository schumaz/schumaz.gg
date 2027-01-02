import { useState } from "react";
import { vi } from "vitest";
import { AramMayhemPanel, AramTab } from "../AramTab";
import { computeOrderedSpells } from "../../../utils/spells";
import { mockAhriAugments, mockAramChampions, mockMayhemChampions } from "./aramFixtures";
import type { AramChampionRank, ChampionBuild } from "../../../types";

const makeMode = (savedMode: "aram" | "aram_mayhem") => ({
  savedMode,
  showChooser: false,
  onSelectMode: vi.fn(),
});

export function ControlledClassicAramTab({
  selectedChampion = null,
  build = null,
  buildLoading = false,
  buildError = null,
  onSelectChampion = vi.fn(),
  onBackToList = vi.fn(),
  onRetryBuild = vi.fn(),
}: {
  selectedChampion?: AramChampionRank | null;
  build?: ChampionBuild | null;
  buildLoading?: boolean;
  buildError?: string | null;
  onSelectChampion?: (champion: AramChampionRank) => void;
  onBackToList?: () => void;
  onRetryBuild?: () => void;
}) {
  const [spellPairIndex, setSpellPairIndex] = useState(0);
  const [runePageIndex, setRunePageIndex] = useState(0);
  const [buildIndex, setBuildIndex] = useState(0);
  return (
    <AramTab
      isActive={true}
      mode={makeMode("aram")}
      tierList={{ lists: { aram: mockAramChampions }, loading: {}, errors: {}, onRetry: vi.fn() }}
      classic={{
        selectedChampion,
        build,
        buildLoading,
        buildError,
        orderedSpells: computeOrderedSpells(build?.spells, spellPairIndex, build?.spell_options, "D", false),
        spellPairIndex,
        runePageIndex,
        buildIndex,
        onSelectChampion,
        onBackToList,
        onRetryBuild,
        onSelectSpellPair: setSpellPairIndex,
        onSelectRunePage: setRunePageIndex,
        onSelectBuild: setBuildIndex,
      }}
    />
  );
}

export function ControlledMayhemAramTab({
  panel: controlledPanel,
  buildsByChampion = {},
  buildLoading = false,
  buildError = null,
  augmentsByChampion = { ahri: mockAhriAugments },
  onSelectChampion = vi.fn(),
  favoriteChampionIds,
  onRetryBuild,
}: {
  panel?: AramMayhemPanel;
  buildsByChampion?: Record<string, ChampionBuild>;
  buildLoading?: boolean;
  buildError?: string | null;
  augmentsByChampion?: Record<string, typeof mockAhriAugments>;
  onSelectChampion?: (key: string) => void;
  favoriteChampionIds?: ReadonlySet<number>;
  onRetryBuild?: () => void;
}) {
  const [panel, setPanel] = useState<AramMayhemPanel>("augments");
  const [spellPairIndex, setSpellPairIndex] = useState(0);
  const [buildIndex, setBuildIndex] = useState(0);
  const activePanel = controlledPanel ?? panel;
  const activeBuild = buildsByChampion.ahri ?? null;
  return (
    <AramTab
      isActive={true}
      mode={makeMode("aram_mayhem")}
      tierList={{ lists: { aram_mayhem: mockMayhemChampions }, loading: {}, errors: {}, onRetry: vi.fn() }}
      favoriteChampionIds={favoriteChampionIds}
      mayhem={{
        selectedChampionKey: "ahri",
        onSelectChampion,
        augmentsByChampion,
        augmentsLoading: false,
        augmentsError: null,
        onRetryAugments: vi.fn(),
        panel: activePanel,
        onSelectPanel: setPanel,
        buildsByChampion,
        buildLoading,
        buildError,
        orderedSpells: computeOrderedSpells(activeBuild?.spells, spellPairIndex, activeBuild?.spell_options, "D", false),
        spellPairIndex,
        buildIndex,
        onSelectSpellPair: setSpellPairIndex,
        onSelectBuild: setBuildIndex,
        onRetryBuild,
      }}
    />
  );
}
