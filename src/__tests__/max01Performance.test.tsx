import { memo, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import * as i18n from "../i18n";
import {
  DEFAULT_TOOLTIP_OPEN_DELAY_MS,
  Tooltip,
  TooltipProvider,
} from "../components/ui/Tooltip";
import { TabErrorBoundary, ShellErrorBoundary } from "../components/ui/ErrorBoundary";
import { ItemBlocks } from "../components/ui/ItemBlocks";
import { RuneTree } from "../components/ui/RuneTree";
import { RankedTierListCard } from "../features/ranked/RankedTierListCard";
import { ArenaTierListCard } from "../features/arena/ArenaTierListCard";
import { MatchItemsGrid } from "../features/profile/MatchItemsGrid";
import { MatchRowSummary } from "../features/profile/MatchRowSummary";
import { mockProfile } from "../features/profile/__tests__/profileFixtures";
import {
  MatchLoadoutSlots,
  ScoreboardAugmentsStrip,
} from "../features/profile/ScoreboardLoadoutCell";
import { AramClassicView } from "../features/aram/AramClassicView";
import { AramClassicChampionDetail } from "../features/aram/AramClassicChampionDetail";
import { AramMayhemView } from "../features/aram/AramMayhemView";
import { AramMayhemAugmentsPanel } from "../features/aram/AramMayhemAugmentsPanel";
import { AramMayhemBuildPanel } from "../features/aram/AramMayhemBuildPanel";
import { SettingsGeneralSection } from "../features/settings/SettingsGeneralSection";
import { SettingsAppearanceSection } from "../features/settings/SettingsAppearanceSection";
import { SettingsAutomationSection } from "../features/settings/SettingsAutomationSection";
import { SettingsSystemSection } from "../features/settings/SettingsSystemSection";
import { mockAhriBuild } from "./mockAhriBuildFixture";

const REACT_MEMO_SYMBOL = Symbol.for("react.memo");
const noop = () => {};

describe("MAX-01.4 Memoization & Render Isolation", () => {
  afterEach(() => {
    vi.useRealTimers();
  });
  it("wraps heavy tab subtrees, error boundaries, and build/loadout renderers with React.memo", () => {
    const memoized = [
      TabErrorBoundary,
      ShellErrorBoundary,
      ItemBlocks,
      RuneTree,
      RankedTierListCard,
      ArenaTierListCard,
      MatchItemsGrid,
      MatchRowSummary,
      MatchLoadoutSlots,
      ScoreboardAugmentsStrip,
      AramClassicView,
      AramClassicChampionDetail,
      AramMayhemView,
      AramMayhemAugmentsPanel,
      AramMayhemBuildPanel,
      SettingsGeneralSection,
      SettingsAppearanceSection,
      SettingsAutomationSection,
      SettingsSystemSection,
    ];

    for (const component of memoized) {
      expect((component as unknown as { $$typeof?: symbol }).$$typeof).toBe(REACT_MEMO_SYMBOL);
    }
  });

  it("prevents re-rendering ItemBlocks, RuneTree, and MatchItemsGrid when unrelated parent state updates", () => {
    const useTranslationSpy = vi.spyOn(i18n, "useTranslation");
    const itemIds = [3157, 3089, 3165, 3020, 4645, 3135];
    const itemUrls = itemIds.map((id) => `https://ddragon.leagueoflegends.com/cdn/16.22.1/img/item/${id}.png`);

    const SiblingProbe = memo(function SiblingProbe({ count }: { count: number }) {
      return <span data-testid="sibling-count">{count}</span>;
    });

    function Harness() {
      const [tick, setTick] = useState(0);
      return (
        <div>
          <button type="button" data-testid="tick-btn" onClick={() => setTick((n) => n + 1)}>
            {tick}
          </button>
          <SiblingProbe count={tick} />
          <TabErrorBoundary tabId="ranked" isActive={true}>
            <ItemBlocks build={mockAhriBuild} selectedBuildIndex={0} onSelectBuild={noop} />
            <RuneTree build={mockAhriBuild} selectedRunePageIndex={0} onSelectRunePage={noop} />
            <MatchItemsGrid itemIds={itemIds} itemIconUrls={itemUrls} />
            <MatchRowSummary match={mockProfile.recent_matches[0]} />
          </TabErrorBoundary>
        </div>
      );
    }

    render(<Harness />);
    const callsAfterMount = useTranslationSpy.mock.calls.length;
    expect(callsAfterMount).toBeGreaterThan(0);

    for (let i = 0; i < 4; i += 1) {
      fireEvent.click(screen.getByTestId("tick-btn"));
    }

    expect(screen.getByTestId("sibling-count")).toHaveTextContent("4");
    expect(useTranslationSpy).toHaveBeenCalledTimes(callsAfterMount);
    useTranslationSpy.mockRestore();
  });

  it("avoids layout reads on quick mouse sweeps and isolates TooltipProvider sibling renders", () => {
    vi.useFakeTimers();
    const siblingRenderSpy = vi.fn();
    const rectSpy = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect");

    const SiblingTree = memo(function SiblingTree() {
      siblingRenderSpy();
      return (
        <>
          <Tooltip content={() => <span>Tip 1</span>} ariaLabel="Grid icon 1">
            <span>1</span>
          </Tooltip>
          <Tooltip content={() => <span>Tip 2</span>} ariaLabel="Grid icon 2">
            <span>2</span>
          </Tooltip>
        </>
      );
    });

    render(
      <TooltipProvider>
        <SiblingTree />
      </TooltipProvider>
    );

    expect(siblingRenderSpy).toHaveBeenCalledTimes(1);
    rectSpy.mockClear();

    const icon1 = screen.getByLabelText("Grid icon 1");
    const icon2 = screen.getByLabelText("Grid icon 2");

    fireEvent.mouseEnter(icon1);
    fireEvent.mouseLeave(icon1);
    fireEvent.mouseEnter(icon2);
    fireEvent.mouseLeave(icon2);
    act(() => {
      vi.advanceTimersByTime(DEFAULT_TOOLTIP_OPEN_DELAY_MS * 2);
    });
    expect(rectSpy).not.toHaveBeenCalled();
    expect(siblingRenderSpy).toHaveBeenCalledTimes(1);

    fireEvent.mouseEnter(icon1);
    act(() => {
      vi.advanceTimersByTime(DEFAULT_TOOLTIP_OPEN_DELAY_MS);
    });
    expect(screen.getByRole("tooltip")).toHaveTextContent("Tip 1");
    expect(siblingRenderSpy).toHaveBeenCalledTimes(1);

    rectSpy.mockRestore();
  });
});
