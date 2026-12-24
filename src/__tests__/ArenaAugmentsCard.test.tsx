import { describe, it, expect } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import { ArenaAugmentsCard } from "../components/ui/ArenaAugmentsCard";
import type { ArenaAugmentEntry } from "../types";

const sampleAugments: ArenaAugmentEntry[] = [
  {
    id: 101,
    name: "Duelo Místico",
    desc: "Seus ataques reduzem o tempo de recarga das habilidades em 1,5 segundo e aplicam dano mágico adicional contínuo.",
    icon_url: "mystic.png",
    rarity: 8,
    play: 4200,
    win: 2562,
    first_place: 840,
    win_rate: 61.0,
    first_place_rate: 20.0,
    avg_placement: 2.8,
    pick_rate: 18.4,
  },
  {
    id: 102,
    name: "Mãos Ágeis",
    desc: "Recebe Velocidade de Ataque adicional permanente ao longo da partida.",
    icon_url: "deft.png",
    rarity: 1,
    play: 3100,
    win: 1705,
    first_place: 465,
    win_rate: 55.0,
    first_place_rate: 15.0,
    avg_placement: 3.3,
    pick_rate: 14.1,
  },
  {
    id: 103,
    name: "Fúria Dupla",
    desc: "Efeitos ao contato ativam duas vezes a cada dois ataques.",
    icon_url: "twice.png",
    rarity: 4,
    play: 2900,
    win: 1682,
    first_place: 522,
    win_rate: 58.0,
    first_place_rate: 18.0,
    avg_placement: 3.0,
    pick_rate: 12.8,
  },
];

describe("ArenaAugmentsCard", () => {
  it("filters augments instantly via SearchInput (accent/space-insensitive) alongside rarity filter and restores on clear", () => {
    render(<ArenaAugmentsCard augments={sampleAugments} />);

    const card = screen.getByTestId("arena-augments-card");
    expect(within(card).getByText("3")).toHaveClass("arena-count-pill");

    const searchInput = screen.getByLabelText("Buscar aprimoramento na Arena");
    fireEvent.change(searchInput, { target: { value: "maosageis" } });

    expect(within(card).getByText("1")).toHaveClass("arena-count-pill");
    expect(screen.getByTestId("arena-augment-102")).toBeInTheDocument();
    expect(screen.queryByTestId("arena-augment-101")).not.toBeInTheDocument();
    expect(screen.queryByTestId("arena-augment-103")).not.toBeInTheDocument();

    // Combining incompatible rarity shows the search empty state
    const allRarityBtn = screen.getByTestId("arena-rarity-btn-all");
    const prismaticRarityBtn = screen.getByTestId("arena-rarity-btn-8");
    expect(allRarityBtn).toHaveAttribute("aria-pressed", "true");
    expect(prismaticRarityBtn).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(prismaticRarityBtn);
    expect(allRarityBtn).toHaveAttribute("aria-pressed", "false");
    expect(prismaticRarityBtn).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("arena-augments-empty")).toHaveTextContent(
      "Nenhum aprimoramento encontrado com esses filtros."
    );

    // Clearing search while rarity filter stays active shows matching prismatic augment
    fireEvent.click(screen.getByLabelText("Limpar busca de aprimoramento"));
    expect(screen.getByTestId("arena-augment-101")).toBeInTheDocument();
    expect(screen.queryByTestId("arena-augment-102")).not.toBeInTheDocument();
  });

  it("renders a full rich Tooltip on hover/focus with full description, rarity, and stats without native title attributes", async () => {
    render(<ArenaAugmentsCard augments={[sampleAugments[0]]} />);

    const row = screen.getByTestId("arena-augment-101");
    expect(within(row).getByText("Duelo Místico")).not.toHaveAttribute("title");
    expect(within(row).getByText(sampleAugments[0].desc!)).not.toHaveAttribute("title");

    const trigger = screen.getByLabelText("Duelo Místico");
    fireEvent.mouseEnter(trigger);

    const tooltip = await screen.findByTestId("arena-augment-tooltip-101");
    expect(tooltip).toHaveTextContent("Duelo Místico");
    expect(tooltip).toHaveTextContent("Prismático");
    expect(tooltip).toHaveTextContent("61.0% Top 3 · 20.0% 1º · 4.200 partidas");
    expect(tooltip).toHaveTextContent(sampleAugments[0].desc!);

    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByTestId("arena-augment-tooltip-101")).not.toBeInTheDocument();
  });
});
