import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { RankedToolbarCard } from "../features/ranked/RankedToolbarCard";
import { getLaneMeta } from "../features/ranked/rankedHelpers";
import { AramClassicView } from "../features/aram/AramClassicView";
import { AramMayhemAugmentsPanel } from "../features/aram/AramMayhemAugmentsPanel";
import { ControlledMayhemAramTab } from "../features/aram/__tests__/aramTestHarnesses";
import { aramMayhemAhriBuild } from "../features/aram/__tests__/aramFixtures";
import { FilterDropdown } from "../components/ui/FilterDropdown";
import { Tooltip, TooltipProvider } from "../components/ui/Tooltip";
import { ClearCacheModal } from "../features/settings/ClearCacheModal";
import { SettingsCacheSubsection } from "../features/settings/SettingsCacheSubsection";
import { useAnchoredPopover } from "../components/ui/useAnchoredPopover";

describe("MIN-02.1 accessibility polish", () => {
  it("exposes aria-pressed on RankedToolbarCard lane filter buttons", () => {
    const laneMeta = getLaneMeta((key) => key);
    render(
      <RankedToolbarCard
        filters={{ lane: "mid", tier: "emerald_plus", region: "global", patch: "15.10" }}
        tierData={null}
        tierLoading={false}
        search=""
        onSearchChange={vi.fn()}
        tierFilter="all"
        onSelectTierFilter={vi.fn()}
        laneMeta={laneMeta}
        onTierListFilterChange={vi.fn()}
      />
    );

    expect(screen.getByTestId("ranked-lane-tab-all")).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByTestId("ranked-lane-tab-mid")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("ranked-lane-tab-top")).toHaveAttribute("aria-pressed", "false");
  });

  it("exposes aria-pressed on AramMayhemAugmentsPanel rarity filter buttons", () => {
    render(
      <AramMayhemAugmentsPanel
        rarityFilter={4}
        onSelectRarityFilter={vi.fn()}
        augmentSearch=""
        onAugmentSearchChange={vi.fn()}
        augmentsLoading={false}
        augmentsError={null}
        currentAugments={[]}
        onRetryAugments={vi.fn()}
      />
    );

    const group = screen.getByRole("group");
    const buttons = within(group).getAllByRole("button");
    const pressedStates = buttons.map((btn) => btn.getAttribute("aria-pressed"));
    expect(pressedStates).toContain("true");
    expect(pressedStates).toContain("false");
    expect(pressedStates.filter((val) => val === "true")).toHaveLength(1);
  });

  it("supports ArrowLeft/ArrowRight/Home/End navigation and role=tabpanel in AramMayhemView", () => {
    render(<ControlledMayhemAramTab buildsByChampion={{ ahri: aramMayhemAhriBuild }} />);

    const augTab = screen.getByTestId("mayhem-tab-augments");
    const buildTab = screen.getByTestId("mayhem-tab-build");

    expect(augTab).toHaveAttribute("aria-selected", "true");
    expect(augTab).toHaveAttribute("tabindex", "0");
    expect(buildTab).toHaveAttribute("tabindex", "-1");
    expect(screen.getByRole("tabpanel")).toHaveAttribute("aria-labelledby", "mayhem-tab-augments");

    fireEvent.keyDown(augTab, { key: "ArrowRight" });
    expect(buildTab).toHaveAttribute("aria-selected", "true");
    expect(buildTab).toHaveFocus();
    expect(screen.getByRole("tabpanel")).toHaveAttribute("aria-labelledby", "mayhem-tab-build");

    fireEvent.keyDown(buildTab, { key: "ArrowLeft" });
    expect(augTab).toHaveAttribute("aria-selected", "true");
    expect(augTab).toHaveFocus();

    fireEvent.keyDown(augTab, { key: "End" });
    expect(buildTab).toHaveAttribute("aria-selected", "true");
    expect(buildTab).toHaveFocus();

    fireEvent.keyDown(buildTab, { key: "Home" });
    expect(augTab).toHaveAttribute("aria-selected", "true");
    expect(augTab).toHaveFocus();
  });
});

function PopoverWithTooltipHarness() {
  const { open, triggerRef, togglePopover } = useAnchoredPopover({ preferredWidth: 200 });
  return (
    <TooltipProvider>
      <button ref={triggerRef} type="button" data-testid="popover-toggle" onClick={togglePopover}>
        {open ? "open" : "closed"}
      </button>
      <Tooltip content={<span>Tip</span>} ariaLabel="Tip trigger">
        <span>Hover</span>
      </Tooltip>
    </TooltipProvider>
  );
}

describe("MIN-02.2 Escape capture, type-ahead cycling, empty/disabled states, and PT-BR labels", () => {
  it("dismisses Tooltip on Escape in capture phase without closing popover or ClearCacheModal on the same press", () => {
    const onCloseModal = vi.fn();
    render(
      <>
        <PopoverWithTooltipHarness />
        <ClearCacheModal
          cacheInfo={{ totalBytes: 1024, assetsBytes: 512, dataBytes: 512, fileCount: 2 }}
          formatBytes={(b) => `${b} B`}
          onSelectScope={vi.fn()}
          onClose={onCloseModal}
        />
      </>
    );

    fireEvent.click(screen.getByTestId("popover-toggle"));
    expect(screen.getByTestId("popover-toggle")).toHaveTextContent("open");

    fireEvent.focus(screen.getByLabelText("Tip trigger"));
    expect(screen.getByRole("tooltip")).toBeInTheDocument();

    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    expect(screen.getByTestId("popover-toggle")).toHaveTextContent("open");
    expect(onCloseModal).not.toHaveBeenCalled();

    // Second Escape closes the popover without closing the modal beneath it
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(screen.getByTestId("popover-toggle")).toHaveTextContent("closed");
    expect(onCloseModal).not.toHaveBeenCalled();

    // Third Escape closes the modal
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(onCloseModal).toHaveBeenCalledTimes(1);
  });

  it("cycles closed FilterDropdown type-ahead starting from (selectedIndex + 1) % options.length", () => {
    const onChange = vi.fn();
    const options = [
      { value: "a1", label: "Alpha One" },
      { value: "b1", label: "Bravo" },
      { value: "a2", label: "Alpha Two" },
    ];
    const { rerender } = render(
      <div>
        <span id="cycle-label">Pick</span>
        <FilterDropdown
          id="cycle-dd"
          labelId="cycle-label"
          testId="cycle-trigger"
          value="a1"
          options={options}
          onChange={onChange}
        />
      </div>
    );

    const trigger = screen.getByTestId("cycle-trigger");
    fireEvent.keyDown(trigger, { key: "a" });
    expect(onChange).toHaveBeenLastCalledWith("a2");

    rerender(
      <div>
        <span id="cycle-label">Pick</span>
        <FilterDropdown
          id="cycle-dd"
          labelId="cycle-label"
          testId="cycle-trigger"
          value="a2"
          options={options}
          onChange={onChange}
        />
      </div>
    );
    fireEvent.keyDown(trigger, { key: "a" });
    expect(onChange).toHaveBeenLastCalledWith("a1");
  });

  it("handles empty AramClassicView state, null cacheInfo disabled button, and Cartinhas PT-BR labels", () => {
    const { rerender } = render(
      <AramClassicView
        currentChampions={[]}
        filteredAramChampions={[]}
        isLoadingList={false}
        listError={null}
        aramSearch="   "
        onSearchChange={vi.fn()}
        onRetryTierList={vi.fn()}
      />
    );
    expect(screen.getByText("Nenhum campeão encontrado.")).toBeInTheDocument();

    rerender(
      <AramClassicView
        currentChampions={[]}
        filteredAramChampions={[]}
        isLoadingList={false}
        listError={null}
        aramSearch="Ahri"
        onSearchChange={vi.fn()}
        onRetryTierList={vi.fn()}
      />
    );
    expect(screen.getByText('Nenhum campeão encontrado para "Ahri".')).toBeInTheDocument();

    render(<SettingsCacheSubsection cacheInfo={null} cacheLoading={false} cacheStatus="idle" />);
    expect(screen.getByTestId("settings-cache-clear-btn")).toBeDisabled();

    render(<ControlledMayhemAramTab buildsByChampion={{ ahri: aramMayhemAhriBuild }} />);
    expect(screen.getByTestId("mayhem-tab-augments")).toHaveTextContent("Cartinhas");
    expect(
      screen.getByRole("tablist", { name: "Alternar entre Cartinhas e Build & Feitiços" })
    ).toBeInTheDocument();
  });
});
