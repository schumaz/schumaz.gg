import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import { BuildSelector } from "../components/ui/BuildSelector";
import { I18nProvider } from "../i18n";
import { UnifiedBuildOption } from "../types";

describe("BuildSelector", () => {
  const mockOptions: UnifiedBuildOption[] = [
    {
      name: "Build 1 (Mais Feita)",
      core_item_ids: [3089, 3157, 3135],
      core_item_icon_urls: ["rabadon.png", "zhonya.png", "void.png"],
      final_item_ids: [3089, 3157, 3135, 3020, 3165, 3102],
      final_item_icon_urls: ["1.png", "2.png", "3.png", "4.png", "5.png", "6.png"],
      play: 10000,
      win: 5500,
      pick_rate: 60.0,
    },
    {
      name: "Build 2",
      core_item_ids: [6653, 3157, 3089],
      core_item_icon_urls: ["liandry.png", "zhonya.png", "rabadon.png"],
      final_item_ids: [6653, 3157, 3089, 3020, 3165, 3102],
      final_item_icon_urls: ["1.png", "2.png", "3.png", "4.png", "5.png", "6.png"],
      play: 5000,
      win: 2600,
      pick_rate: 30.0,
    },
  ];

  it("renders build cards with names, pick rate stats, core icons and handles selection", () => {
    const handleSelect = vi.fn();

    render(
      <BuildSelector
        buildOptions={mockOptions}
        selectedBuildIndex={0}
        onSelectBuild={handleSelect}
      />
    );

    expect(screen.getByTestId("unified-build-selector")).toBeInTheDocument();
    const pillsGrid = screen
      .getByTestId("unified-build-selector")
      .querySelector(".unified-build-pills") as HTMLElement;
    expect(pillsGrid.style.gridTemplateColumns).toBe("");
    expect(screen.getByText("Build 1 (Mais Feita)")).toBeInTheDocument();
    expect(screen.getByText("Build 2")).toBeInTheDocument();
    expect(screen.getByText("60.0%")).toBeInTheDocument();
    expect(screen.getByText("30.0%")).toBeInTheDocument();

    const firstCard = screen.getByTestId("build-opt-btn-0");
    expect(firstCard).toHaveClass("active");
    expect(firstCard.querySelectorAll(".build-pill-mini-icon")).toHaveLength(3);
    expect(firstCard.querySelectorAll(".build-pill-icon-sep")).toHaveLength(2);
    expect(firstCard.querySelector(".build-pill-top .build-pill-stat")).toHaveTextContent("60.0%");
    expect(within(firstCard).getByText("55.0% WR")).toHaveClass("is-high");
    expect(firstCard.querySelector(".build-pill-top")).toHaveAttribute(
      "title",
      expect.stringMatching(/Build 1 \(Mais Feita\) · 55\.0% WR · 10\.000 partidas \(60\.0%\)/)
    );

    const secondPill = screen.getByTestId("build-opt-btn-1");
    expect(within(secondPill).getByText("52.0% WR")).toHaveClass("is-high");
    fireEvent.click(secondPill);

    expect(handleSelect).toHaveBeenCalledWith(1);
  });

  it("localizes option names, compact game counts via i18n, and omits WR when play is zero", () => {
    const fallbackOptions: UnifiedBuildOption[] = [
      { ...mockOptions[0], pick_rate: null, play: 10000, win: 4700 },
      { ...mockOptions[1], pick_rate: null, play: 0, win: 0 },
    ];

    render(
      <I18nProvider locale="en_US">
        <BuildSelector
          buildOptions={fallbackOptions}
          selectedBuildIndex={0}
          onSelectBuild={vi.fn()}
        />
      </I18nProvider>
    );

    const firstCard = screen.getByTestId("build-opt-btn-0");
    expect(within(firstCard).getByText("Build 1 (Most Popular)")).toBeInTheDocument();
    expect(within(firstCard).getByText("10.0k")).toBeInTheDocument();
    expect(within(firstCard).getByText("47.0% WR")).toHaveClass("is-low");

    const secondCard = screen.getByTestId("build-opt-btn-1");
    expect(within(secondCard).getByText("Build 2")).toBeInTheDocument();
    expect(within(secondCard).queryByText(/WR/)).not.toBeInTheDocument();
  });

  it("renders rich item tooltips on core icons when itemMetadata is provided", async () => {
    render(
      <BuildSelector
        buildOptions={mockOptions}
        selectedBuildIndex={0}
        onSelectBuild={vi.fn()}
        itemMetadata={{
          3089: {
            id: 3089,
            name: "Capuz da Morte de Rabadon",
            gold_total: 3500,
            stats: ["130 de Poder de Habilidade"],
            plaintext: "Aumenta drasticamente o Poder de Habilidade.",
          },
        }}
      />
    );

    const firstCard = screen.getByTestId("build-opt-btn-0");
    const firstIconFrame = firstCard.querySelector(".build-pill-mini-frame")!;
    fireEvent.mouseEnter(firstIconFrame.parentElement!);

    const tooltip = await screen.findByRole("tooltip");
    expect(tooltip).toHaveTextContent("Capuz da Morte de Rabadon");
    expect(tooltip).toHaveTextContent(/3[.,]500 ouro/);
  });

  it("returns null if options are missing or single", () => {
    const { container } = render(
      <BuildSelector
        buildOptions={[mockOptions[0]]}
        selectedBuildIndex={0}
        onSelectBuild={vi.fn()}
      />
    );

    expect(container.firstChild).toBeNull();
  });
});
