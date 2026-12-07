import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { ItemBlocks } from "../components/ui/ItemBlocks";
import { I18nProvider } from "../i18n";
import { ChampionBuild } from "../types";

describe("ItemBlocks", () => {
  const mockBuild: ChampionBuild = {
    champion_id: 103,
    champion_name: "Ahri",
    win_rate: 51.5,
    pick_rate: 10.0,
    primary_style_id: 8100,
    sub_style_id: 8200,
    selected_perk_ids: [8112, 8126, 8138, 8135, 8226, 8210, 5008, 5008, 5001],
    spell1_id: 4,
    spell2_id: 14,
    item_blocks: [
      { kind: "starter", title: "Itens Iniciais", item_ids: [1056, 2003], item_icon_urls: ["starter1.png", "starter2.png"] },
      { kind: "core", title: "Primeiros 3 Itens", item_ids: [3089, 3157, 3135], item_icon_urls: ["1.png", "2.png", "3.png"] },
      { kind: "boots", title: "3 Botas Mais Feitas", item_ids: [3020], item_icon_urls: ["boots.png"] },
      { kind: "final", title: "Build Final", item_ids: [3089, 3157, 3135, 3020, 3165, 3102] },
      { kind: "situational", title: "Itens Situacionais / Úteis", item_ids: [3157, 3102] },
    ],
    build_options: [
      {
        name: "Build 1 (Mais Feita)",
        core_item_ids: [3089, 3157, 3135],
        core_item_icon_urls: ["1.png", "2.png", "3.png"],
        final_item_ids: [3089, 3157, 3135, 3020, 3165, 3102],
        final_item_icon_urls: ["1.png", "2.png", "3.png", "4.png", "5.png", "6.png"],
        situational_item_ids: [3157, 3102],
        situational_item_icon_urls: ["zhonya.png", "banshee.png"],
        play: 10000,
        win: 5500,
        pick_rate: 60.0,
      },
      {
        name: "Build 2",
        core_item_ids: [6653, 3157, 3089],
        core_item_icon_urls: ["liandry.png", "zhonya.png", "rabadon.png"],
        final_item_ids: [6653, 3157, 3089, 3020, 3165, 3102],
        final_item_icon_urls: ["liandry.png", "zhonya.png", "rabadon.png", "4.png", "5.png", "6.png"],
        situational_item_ids: [3116, 3151],
        situational_item_icon_urls: ["rylais.png", "morello.png"],
        play: 5000,
        win: 2600,
        pick_rate: 30.0,
      },
    ],
  };

  it("renders all 5 shop blocks with rebranded layout, telemetry pill and handles build option selection", () => {
    const handleSelectBuild = vi.fn();

    const { container } = render(
      <ItemBlocks
        build={mockBuild}
        selectedBuildIndex={0}
        onSelectBuild={handleSelectBuild}
      />
    );

    expect(screen.getByTestId("item-blocks")).toBeInTheDocument();
    expect(screen.getByText("Build na Loja")).toBeInTheDocument();
    expect(screen.getByTestId("active-build-meta")).toHaveTextContent(/60\.0% escolha/i);
    expect(screen.getByTestId("active-build-meta")).toHaveTextContent(/10[.,]000 partidas/i);

    expect(screen.getByText("1. Itens Iniciais")).toBeInTheDocument();
    expect(screen.getByText("2. Primeiros 3 Itens")).toBeInTheDocument();
    expect(screen.getByText("3. 3 Botas Mais Feitas")).toBeInTheDocument();
    expect(screen.getByText("4. Build Final")).toBeInTheDocument();
    expect(screen.getByText("5. Itens Situacionais / Úteis")).toBeInTheDocument();

    expect(screen.getByText("Core Trio")).toBeInTheDocument();
    expect(screen.getByText("6 Itens")).toBeInTheDocument();
    expect(screen.getByText("Opcional")).toBeInTheDocument();
    expect(container.querySelectorAll(".item-flow-arrow")).toHaveLength(2);
    expect(container.querySelector(".block-kind-starter")).toBeInTheDocument();
    expect(container.querySelector(".block-kind-boots")).toBeInTheDocument();
    expect(container.querySelector(".block-kind-core")).toBeInTheDocument();
    expect(container.querySelector(".block-kind-final")).toBeInTheDocument();
    expect(container.querySelector(".block-kind-situational")).toBeInTheDocument();

    const build2Btn = screen.getByTestId("build-opt-btn-1");
    fireEvent.click(build2Btn);

    expect(handleSelectBuild).toHaveBeenCalledWith(1);
  });

  it("classifies, localizes, and maps build options via ItemBlockKind regardless of block title", () => {
    const customTitledBuild: ChampionBuild = {
      ...mockBuild,
      item_blocks: [
        { kind: "starter", title: "Opaque A", item_ids: [1056] },
        { kind: "core", title: "Opaque B", item_ids: [9991, 9992, 9993] },
        { kind: "boots", title: "Opaque C", item_ids: [3020] },
        { kind: "final", title: "Opaque D", item_ids: [9994] },
        { kind: "situational", title: "Opaque E", item_ids: [9995] },
        { kind: "other", title: "Custom Fallback", item_ids: [2055] },
      ],
    };

    const { container } = render(
      <ItemBlocks
        build={customTitledBuild}
        selectedBuildIndex={1}
        onSelectBuild={vi.fn()}
      />
    );

    expect(screen.getByText("1. Itens Iniciais")).toBeInTheDocument();
    expect(screen.getByText("2. Primeiros 3 Itens")).toBeInTheDocument();
    expect(screen.getByText("3. 3 Botas Mais Feitas")).toBeInTheDocument();
    expect(screen.getByText("4. Build Final")).toBeInTheDocument();
    expect(screen.getByText("5. Itens Situacionais / Úteis")).toBeInTheDocument();
    expect(screen.getByText("6. Custom Fallback")).toBeInTheDocument();
    expect(container.querySelector(".block-span-full")).toBeInTheDocument();
    expect(container.querySelector(".block-kind-core img[alt='Item 6653']")).toBeInTheDocument();
    expect(container.querySelector(".block-kind-final img[alt='Item 6653']")).toBeInTheDocument();
    expect(container.querySelector(".block-kind-situational img[alt='Item 3116']")).toBeInTheDocument();
  });

  it("renders Arena Prismatic block and expands it to full width when champion has no boots (e.g. Cassiopeia)", () => {
    const arenaNoBootsBuild: ChampionBuild = {
      ...mockBuild,
      champion_id: 69,
      champion_name: "Cassiopeia",
      active_tier: "arena",
      supports_runes: false,
      supports_spells: false,
      build_options: [],
      item_blocks: [
        { kind: "prismatic", title: "Itens Prismáticos", item_ids: [443090, 447109], item_icon_urls: ["p1.png", "p2.png"] },
        { kind: "core", title: "Primeiros 3 Itens", item_ids: [223003, 223116, 226653] },
        { kind: "boots", title: "3 Botas Mais Feitas", item_ids: [] },
        { kind: "final", title: "Build Final", item_ids: [223003, 223116, 226653, 223089] },
        { kind: "situational", title: "Itens Situacionais / Úteis", item_ids: [223157] },
      ],
    };

    const { container } = render(
      <ItemBlocks
        build={arenaNoBootsBuild}
        selectedBuildIndex={0}
        onSelectBuild={vi.fn()}
      />
    );

    expect(screen.getByText("1. Itens Prismáticos")).toBeInTheDocument();
    expect(screen.getByText("Prismático")).toBeInTheDocument();
    expect(screen.queryByText(/Botas/i)).not.toBeInTheDocument();
    expect(container.querySelector(".block-kind-prismatic.block-span-full")).toBeInTheDocument();
    expect(container.querySelector(".grid-blocks-arena")).toBeInTheDocument();
  });

  it("uses consultation labels in readOnly mode", () => {
    render(
      <ItemBlocks
        build={mockBuild}
        selectedBuildIndex={0}
        onSelectBuild={vi.fn()}
        readOnly={true}
      />
    );

    expect(screen.getByText("Build Recomendada")).toBeInTheDocument();
    expect(screen.queryByText("Build na Loja")).not.toBeInTheDocument();
    expect(screen.getByTestId("active-build-meta")).toHaveTextContent(/60\.0% uso/i);
    expect(screen.queryByText(/escolha/i)).not.toBeInTheDocument();
  });

  it("shows rich item tooltip with gold, stats and summary instead of block title", async () => {
    const buildWithMeta: ChampionBuild = {
      ...mockBuild,
      item_metadata: {
        3089: {
          id: 3089,
          name: "Capuz da Morte de Rabadon",
          gold_total: 3500,
          stats: ["130 de Poder de Habilidade"],
          plaintext: "Aumenta drasticamente o Poder de Habilidade.",
        },
      },
    };

    const { container } = render(
      <ItemBlocks
        build={buildWithMeta}
        selectedBuildIndex={0}
        onSelectBuild={vi.fn()}
      />
    );

    const itemBox = container.querySelector(".block-kind-core .item-icon-box")!;
    expect(itemBox).not.toHaveAttribute("title");

    fireEvent.mouseEnter(itemBox.parentElement!);
    const tooltip = await screen.findByRole("tooltip");
    expect(tooltip).toHaveTextContent("Capuz da Morte de Rabadon");
    expect(tooltip).toHaveTextContent(/3[.,]500 ouro/);
    expect(tooltip).toHaveTextContent("130 de Poder de Habilidade");
    expect(tooltip).toHaveTextContent("Aumenta drasticamente o Poder de Habilidade.");
    expect(screen.queryByTestId("core-gold-total")).not.toBeInTheDocument();
  });

  it("sums and formats Core trio total gold via i18n across locales and active build options", () => {
    const buildWithFullCoreMeta: ChampionBuild = {
      ...mockBuild,
      item_metadata: {
        3089: { id: 3089, name: "Rabadon", gold_total: 3500, stats: [], plaintext: "" },
        3157: { id: 3157, name: "Zhonya", gold_total: 3250, stats: [], plaintext: "" },
        3135: { id: 3135, name: "Cajado do Vazio", gold_total: 2550, stats: [], plaintext: "" },
        6653: { id: 6653, name: "Liandry", gold_total: 3000, stats: [], plaintext: "" },
      },
    };

    const { rerender } = render(
      <I18nProvider locale="pt_BR">
        <ItemBlocks
          build={buildWithFullCoreMeta}
          selectedBuildIndex={0}
          onSelectBuild={vi.fn()}
        />
      </I18nProvider>
    );

    expect(screen.getByTestId("core-gold-total")).toHaveTextContent("9.300g");
    expect(screen.getByTestId("core-gold-total")).toHaveAttribute("title", "9.300 ouro");

    rerender(
      <I18nProvider locale="en_US">
        <ItemBlocks
          build={buildWithFullCoreMeta}
          selectedBuildIndex={1}
          onSelectBuild={vi.fn()}
        />
      </I18nProvider>
    );

    expect(screen.getByTestId("core-gold-total")).toHaveTextContent("9,750g");
  });
});
