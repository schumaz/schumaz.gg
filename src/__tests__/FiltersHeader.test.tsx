import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { FiltersHeader } from "../components/ui/FiltersHeader";
import { ChampionBuild, ChampSelectedPayload } from "../types";

const mockBuild: ChampionBuild = {
  champion_id: 103,
  champion_name: "Ahri",
  win_rate: 52.4,
  pick_rate: 8.5,
  primary_style_id: 8000,
  sub_style_id: 8100,
  selected_perk_ids: [8005, 9111, 9104, 8014, 8139, 8135, 5008, 5008, 5001],
  spell1_id: 4,
  spell2_id: 32,
  item_blocks: [],
};

const summonerRiftChampSelect: ChampSelectedPayload = {
  champion_id: 103,
  queue_id: 420,
  queue_mode: "SummonersRift",
  locked_in: true,
};

describe("FiltersHeader", () => {
  it("renders Arena badge, Arena metrics, and hides Elo/Rota/Servidor selectors when queue_mode is Arena", () => {
    const arenaChampSelect: ChampSelectedPayload = {
      champion_id: 103,
      queue_id: 1700,
      queue_mode: "Arena",
      locked_in: true,
    };

    render(
      <FiltersHeader
        build={{
          ...mockBuild,
          active_tier: "arena",
          supports_runes: false,
          supports_spells: false,
          first_place_rate: 15.2,
        }}
        champSelect={arenaChampSelect}
        loading={false}
        onFilterChange={vi.fn()}
      />
    );

    expect(screen.getByText("Arena (3x6)")).toBeInTheDocument();
    expect(screen.getByText("52.4% Top 3")).toBeInTheDocument();
    expect(screen.queryByText("52.4% Win Rate")).not.toBeInTheDocument();
    expect(screen.getByText("15.2% 1º Lugar")).toBeInTheDocument();
    expect(screen.queryByTestId("filter-tier")).not.toBeInTheDocument();
    expect(screen.queryByTestId("filter-position")).not.toBeInTheDocument();
    expect(screen.queryByTestId("filter-region")).not.toBeInTheDocument();
    expect(screen.getByTestId("filter-patch")).toBeInTheDocument();
  });

  it("renders ARAM Mayhem badge and hides Rota selector when queue_mode is AramMayhem", () => {
    const mockChampSelect: ChampSelectedPayload = {
      champion_id: 103,
      queue_id: 2400,
      queue_mode: "AramMayhem",
      locked_in: true,
    };

    render(
      <FiltersHeader
        build={mockBuild}
        champSelect={mockChampSelect}
        loading={false}
        onFilterChange={vi.fn()}
      />
    );

    expect(screen.getByText("ARAM Mayhem (Howling Abyss)")).toBeInTheDocument();
    expect(screen.queryByTestId("filter-position")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Rota:")).not.toBeInTheDocument();
    expect(screen.getByTestId("filter-tier")).toBeInTheDocument();
    expect(screen.getByTestId("filter-region")).toBeInTheDocument();
    expect(screen.getByTestId("filter-patch")).toBeInTheDocument();
  });

  it("renders traditional ARAM badge and hides Rota selector when queue_mode is Aram", () => {
    const mockChampSelect: ChampSelectedPayload = {
      champion_id: 103,
      queue_id: 450,
      queue_mode: "Aram",
      locked_in: true,
    };

    render(
      <FiltersHeader
        build={mockBuild}
        champSelect={mockChampSelect}
        loading={false}
        onFilterChange={vi.fn()}
      />
    );

    expect(screen.getByText("ARAM (Howling Abyss)")).toBeInTheDocument();
    expect(screen.queryByTestId("filter-position")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Rota:")).not.toBeInTheDocument();
  });

  it("renders Rota selector and build win_rate badge when queue_mode is SummonersRift", () => {
    render(
      <FiltersHeader
        build={{ ...mockBuild, active_position: "mid" }}
        champSelect={summonerRiftChampSelect}
        loading={false}
        onFilterChange={vi.fn()}
      />
    );

    expect(screen.getByTestId("filter-position")).toBeInTheDocument();
    expect(screen.getByLabelText("Rota:")).toBeInTheDocument();
    expect(screen.getByText("52.4% Win Rate")).toBeInTheDocument();
    expect(screen.getByText("8.5% Pick Rate")).toBeInTheDocument();
  });

  it("renders custom Elo dropdown with official tier icons for all 11 options and calls onFilterChange", () => {
    const onFilterChange = vi.fn();
    render(
      <FiltersHeader
        build={{ ...mockBuild, active_tier: "emerald_plus" }}
        champSelect={summonerRiftChampSelect}
        loading={false}
        onFilterChange={onFilterChange}
      />
    );

    const tierTrigger = screen.getByTestId("filter-tier");
    expect(tierTrigger).toHaveAttribute("role", "combobox");
    expect(tierTrigger).toHaveAttribute("aria-haspopup", "listbox");
    expect(tierTrigger).toHaveAttribute("aria-expanded", "false");
    expect(tierTrigger).toHaveTextContent("Esmeralda +");

    const selectedImg = tierTrigger.querySelector("img");
    expect(selectedImg).toBeInTheDocument();
    expect(selectedImg).toHaveAttribute("src", expect.stringContaining("emerald.svg"));

    fireEvent.click(tierTrigger);
    expect(tierTrigger).toHaveAttribute("aria-expanded", "true");

    const listbox = screen.getByRole("listbox", { name: "Elo:" });
    const options = within(listbox).getAllByRole("option");
    expect(options.map((opt) => opt.getAttribute("data-value"))).toEqual([
      "all",
      "challenger",
      "grandmaster",
      "master_plus",
      "diamond_plus",
      "emerald_plus",
      "platinum_plus",
      "gold_plus",
      "silver",
      "bronze",
      "iron",
    ]);

    for (const option of options) {
      const img = option.querySelector("img");
      expect(img).toBeInTheDocument();
      expect(img?.getAttribute("src")).toMatch(/ranked-mini-crests\/.+\.svg$/);
    }

    const diamondOpt = within(listbox).getByRole("option", { name: "Diamante +" });
    fireEvent.click(diamondOpt);

    expect(onFilterChange).toHaveBeenCalledWith("tier", "diamond_plus");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("renders custom Rota dropdown with position icons and calls onFilterChange", () => {
    const onFilterChange = vi.fn();
    render(
      <FiltersHeader
        build={{ ...mockBuild, active_position: "mid" }}
        champSelect={summonerRiftChampSelect}
        loading={false}
        onFilterChange={onFilterChange}
      />
    );

    const posTrigger = screen.getByTestId("filter-position");
    expect(posTrigger).toHaveTextContent("Meio");
    expect(posTrigger.querySelector("img")).toHaveAttribute(
      "src",
      expect.stringContaining("position-middle-light.svg")
    );

    fireEvent.click(posTrigger);
    const listbox = screen.getByRole("listbox", { name: "Rota:" });
    const options = within(listbox).getAllByRole("option");

    expect(options.map((opt) => opt.getAttribute("data-value"))).toEqual([
      "top",
      "jungle",
      "mid",
      "adc",
      "support",
    ]);

    for (const option of options) {
      const img = option.querySelector("img");
      expect(img).toBeInTheDocument();
      expect(img?.getAttribute("src")).toMatch(/position-.*-light\.svg$/);
    }

    fireEvent.click(within(listbox).getByRole("option", { name: "Atirador (Bot)" }));
    expect(onFilterChange).toHaveBeenCalledWith("position", "adc");
  });

  it("renders custom Servidor dropdown with SVG flags and acronym labels (BR, KR, Global, etc.)", () => {
    const onFilterChange = vi.fn();
    render(
      <FiltersHeader
        build={{ ...mockBuild, active_region: "br" }}
        champSelect={summonerRiftChampSelect}
        loading={false}
        onFilterChange={onFilterChange}
      />
    );

    const regionTrigger = screen.getByTestId("filter-region");
    expect(regionTrigger).toHaveTextContent("BR");
    expect(regionTrigger).not.toHaveTextContent("Brasil");
    expect(within(regionTrigger).getByTestId("region-icon-br").tagName.toLowerCase()).toBe("svg");

    fireEvent.click(regionTrigger);
    const listbox = screen.getByRole("listbox", { name: "Servidor:" });
    const options = within(listbox).getAllByRole("option");

    expect(options.map((opt) => opt.textContent)).toEqual([
      "Global", "BR", "KR", "NA", "EUW", "EUNE", "LAN", "LAS",
      "OCE", "TR", "RU", "JP", "ME", "SG", "TW", "VN",
    ]);

    for (const option of options) {
      const svg = option.querySelector("svg");
      expect(svg).toBeInTheDocument();
    }

    fireEvent.click(within(listbox).getByRole("option", { name: "KR" }));
    expect(onFilterChange).toHaveBeenCalledWith("region", "kr");
  });
});
