import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { I18nProvider } from "../i18n";
import {
  extractCategoryFailureDetail,
  InjectionStatusPills,
} from "../components/ui/InjectionStatusPills";
import { FiltersHeader } from "../components/ui/FiltersHeader";
import { TooltipProvider } from "../components/ui/Tooltip";
import { ChampSelectTab } from "../features/champ-select/ChampSelectTab";
import { BuildInjected, ChampionBuild, ChampSelectedPayload } from "../types";

const baseBuild: ChampionBuild = {
  champion_id: 103,
  champion_name: "Ahri",
  win_rate: 52.4,
  pick_rate: 8.5,
  primary_style_id: 8000,
  sub_style_id: 8100,
  selected_perk_ids: [8005, 9111, 9104, 8014, 8139, 8135, 5008, 5008, 5001],
  spell1_id: 4,
  spell2_id: 14,
  item_blocks: [],
};

const srChampSelect: ChampSelectedPayload = {
  champion_id: 103,
  queue_id: 420,
  queue_mode: "SummonersRift",
  locked_in: true,
};

const allInjectedReport: BuildInjected = {
  champion_name: "Ahri",
  runes_injected: true,
  spells_injected: true,
  items_injected: true,
  message: "Runas injetadas | Feitiços injetados | Itens injetados",
};

describe("InjectionStatusPills", () => {
  it("renders read-only PT-BR and EN-US status pills with zero manual buttons", () => {
    const { rerender } = render(
      <I18nProvider locale="pt_BR">
        <TooltipProvider>
          <InjectionStatusPills report={allInjectedReport} />
        </TooltipProvider>
      </I18nProvider>
    );

    const strip = screen.getByTestId("injection-status-pills");
    expect(strip).toHaveClass("is-all-injected");
    expect(strip).toHaveTextContent("Runas✓·Feitiços✓·Itens✓");
    expect(within(strip).queryAllByRole("button")).toHaveLength(0);
    expect(screen.getByTestId("injection-pill-runes")).toHaveAttribute(
      "aria-label",
      "Runas: aplicado"
    );

    rerender(
      <I18nProvider locale="en_US">
        <TooltipProvider>
          <InjectionStatusPills report={allInjectedReport} />
        </TooltipProvider>
      </I18nProvider>
    );

    expect(screen.getByTestId("injection-status-pills")).toHaveTextContent(
      "Runes✓·Spells✓·Items✓"
    );
    expect(screen.getByTestId("injection-pill-spells")).toHaveAttribute(
      "aria-label",
      "Spells: applied"
    );
  });

  it("shows discreet tooltips for disabled preferences and failed injections with extracted detail", () => {
    const partialReport: BuildInjected = {
      champion_name: "Ahri",
      runes_injected: false,
      spells_injected: false,
      items_injected: true,
      message: "Falha nas Runas: Sem página editável | Itens injetados",
    };

    render(
      <I18nProvider locale="pt_BR">
        <TooltipProvider>
          <InjectionStatusPills
            report={partialReport}
            autoInjectPrefs={{ runes: true, spells: false, items: true }}
          />
        </TooltipProvider>
      </I18nProvider>
    );

    const strip = screen.getByTestId("injection-status-pills");
    expect(strip).toHaveClass("has-failed");

    const runesPill = screen.getByTestId("injection-pill-runes");
    expect(runesPill).toHaveClass("is-failed");
    expect(runesPill).toHaveTextContent("Runas!");
    fireEvent.focus(runesPill);
    const runesTooltip = screen.getByTestId("injection-tooltip-runes");
    expect(runesTooltip).toHaveTextContent("Falha nas Runas");
    expect(runesTooltip).toHaveTextContent("Sem página editável");
    expect(runesTooltip).not.toHaveTextContent("Itens injetados");

    const spellsPill = screen.getByTestId("injection-pill-spells");
    expect(spellsPill).toHaveClass("is-disabled");
    expect(spellsPill).toHaveTextContent("Feitiços–");
    fireEvent.focus(spellsPill);
    const spellsTooltip = screen.getByTestId("injection-tooltip-spells");
    expect(spellsTooltip).toHaveTextContent("Feitiços desativados");
    expect(spellsTooltip).toHaveTextContent(
      "Injeção automática de feitiços desativada nas Configurações."
    );
  });

  it("omits unsupported categories in ARAM Mayhem and Arena and hides in readOnly FiltersHeader", () => {
    const { rerender } = render(
      <TooltipProvider>
        <FiltersHeader
          build={{ ...baseBuild, supports_runes: false, supports_spells: true }}
          champSelect={{ ...srChampSelect, queue_id: 2400, queue_mode: "AramMayhem" }}
          loading={false}
          onFilterChange={vi.fn()}
          injectionReport={allInjectedReport}
        />
      </TooltipProvider>
    );

    expect(screen.queryByTestId("injection-pill-runes")).not.toBeInTheDocument();
    expect(screen.getByTestId("injection-pill-spells")).toBeInTheDocument();
    expect(screen.getByTestId("injection-pill-items")).toBeInTheDocument();

    rerender(
      <TooltipProvider>
        <FiltersHeader
          build={{ ...baseBuild, supports_runes: false, supports_spells: false, active_tier: "arena" }}
          champSelect={{ ...srChampSelect, queue_id: 1700, queue_mode: "Arena" }}
          loading={false}
          onFilterChange={vi.fn()}
          injectionReport={allInjectedReport}
        />
      </TooltipProvider>
    );

    expect(screen.queryByTestId("injection-pill-runes")).not.toBeInTheDocument();
    expect(screen.queryByTestId("injection-pill-spells")).not.toBeInTheDocument();
    expect(screen.getByTestId("injection-pill-items")).toBeInTheDocument();

    rerender(
      <TooltipProvider>
        <FiltersHeader
          build={baseBuild}
          champSelect={srChampSelect}
          loading={false}
          onFilterChange={vi.fn()}
          readOnly={true}
          injectionReport={allInjectedReport}
        />
      </TooltipProvider>
    );

    expect(screen.queryByTestId("injection-status-pills")).not.toBeInTheDocument();
  });

  it("hides spells pill without false failure during Swiftplay lobby matchmaking", () => {
    const lobbyReport: BuildInjected = {
      champion_name: "Ahri",
      runes_injected: true,
      spells_injected: false,
      items_injected: true,
      message: "Runas injetadas | Itens injetados",
    };

    render(
      <TooltipProvider>
        <ChampSelectTab
          isActive={true}
          build={baseBuild}
          champSelect={{
            ...srChampSelect,
            queue_id: 480,
            is_lobby_preselect: true,
          }}
          summoner={null}
          gameflowPhase="Matchmaking"
          loading={false}
          errorMsg={null}
          orderedSpells={[]}
          flashKey="D"
          selectedSpellPairIndex={0}
          selectedRunePageIndex={0}
          selectedBuildIndex={0}
          injectionReport={lobbyReport}
          onFilterChange={vi.fn()}
          onSelectRunePage={vi.fn()}
          onInvertSpells={vi.fn()}
          onSelectSpellPair={vi.fn()}
          onSelectBuild={vi.fn()}
        />
      </TooltipProvider>
    );

    expect(screen.getByTestId("injection-pill-runes")).toHaveClass("is-injected");
    expect(screen.queryByTestId("injection-pill-spells")).not.toBeInTheDocument();
    expect(screen.getByTestId("injection-pill-items")).toHaveClass("is-injected");
    expect(screen.getByTestId("injection-status-pills")).toHaveClass("is-all-injected");
  });

  it("extracts category failure detail cleanly from multilingual backend messages", () => {
    expect(
      extractCategoryFailureDetail("Runes injected | Spells failed: LCU 500 | Items injected", "spells")
    ).toBe("LCU 500");
    expect(extractCategoryFailureDetail("Runas injetadas", "spells")).toBeNull();
    expect(extractCategoryFailureDetail("LCU unavailable", "items")).toBe("LCU unavailable");
  });
});
