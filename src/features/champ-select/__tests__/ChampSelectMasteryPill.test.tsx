import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { I18nProvider } from "../../../i18n";
import type { ChampionBuild, ChampionMasteryInfo, ChampSelectedPayload } from "../../../types";
import { ChampSelectTab } from "../ChampSelectTab";

const baseBuild: ChampionBuild = {
  champion_id: 103,
  champion_name: "Ahri",
  tier: 1,
  win_rate: 52.4,
  pick_rate: 8.5,
  primary_style_id: 8000,
  sub_style_id: 8100,
  selected_perk_ids: [8005, 9111, 9104, 8014, 8139, 8135, 5008, 5008, 5001],
  spell1_id: 4,
  spell2_id: 14,
  item_blocks: [],
};

const baseChampSelect: ChampSelectedPayload = {
  champion_id: 103,
  queue_id: 420,
  queue_mode: "SummonersRift",
  locked_in: true,
};

const ahriMastery: ChampionMasteryInfo = {
  champion_id: 103,
  champion_name: "Ahri",
  champion_icon_url: "",
  champion_level: 12,
  champion_points: 123_456,
  last_play_time_ms: 0,
  champion_points_since_last_level: 0,
  champion_points_until_next_level: 0,
  tokens_earned: 0,
  mark_required_for_next_level: 0,
};

function renderChampSelect(
  locale: "pt_BR" | "en_US",
  championMastery?: ChampionMasteryInfo | null
) {
  return render(
    <I18nProvider locale={locale}>
      <ChampSelectTab
        isActive={true}
        build={baseBuild}
        champSelect={baseChampSelect}
        summoner={null}
        loading={false}
        errorMsg={null}
        orderedSpells={[]}
        flashKey="D"
        selectedSpellPairIndex={0}
        selectedRunePageIndex={0}
        selectedBuildIndex={0}
        onFilterChange={vi.fn()}
        onSelectRunePage={vi.fn()}
        onInvertSpells={vi.fn()}
        onSelectSpellPair={vi.fn()}
        onSelectBuild={vi.fn()}
        championMastery={championMastery}
      />
    </I18nProvider>
  );
}

describe("ChampSelectTab — Personal Mastery Pill & Right-Aligned Tier Badge", () => {
  it("renders a compact read-only mastery pill in PT-BR with exact points tooltip", () => {
    renderChampSelect("pt_BR", ahriMastery);

    const pill = screen.getByTestId("champ-mastery-pill");
    expect(pill).toHaveTextContent("Nv. 12·123,5k pts");
    expect(pill).toHaveAttribute("title", "Nv. 12 · 123.456 pts");
    expect(pill.closest(".champ-meta-row")).not.toBeNull();
    expect(pill.tagName).toBe("SPAN");

    const tierBadge = screen.getByTestId("champ-tier-badge");
    expect(tierBadge).toHaveTextContent("Tier 1");
    expect(tierBadge.closest(".champ-hero-left")).toBeNull();
    expect(tierBadge.closest(".champ-hero-status-row")).not.toBeNull();
  });

  it("formats compact and sub-1000 mastery points properly in EN-US", () => {
    const { rerender } = renderChampSelect("en_US", ahriMastery);
    expect(screen.getByTestId("champ-mastery-pill")).toHaveTextContent("Lv. 12·123.5k pts");

    rerender(
      <I18nProvider locale="en_US">
        <ChampSelectTab
          isActive={true}
          build={baseBuild}
          champSelect={baseChampSelect}
          summoner={null}
          loading={false}
          errorMsg={null}
          orderedSpells={[]}
          flashKey="D"
          selectedSpellPairIndex={0}
          selectedRunePageIndex={0}
          selectedBuildIndex={0}
          onFilterChange={vi.fn()}
          onSelectRunePage={vi.fn()}
          onInvertSpells={vi.fn()}
          onSelectSpellPair={vi.fn()}
          onSelectBuild={vi.fn()}
          championMastery={{ ...ahriMastery, champion_level: 3, champion_points: 850 }}
        />
      </I18nProvider>
    );

    const pill = screen.getByTestId("champ-mastery-pill");
    expect(pill).toHaveTextContent("Lv. 3·850 pts");
    expect(pill).toHaveAttribute("title", "Lv. 3 · 850 pts");
  });

  it("hides the mastery pill cleanly when offline or mastery is unavailable/zero-level", () => {
    const { rerender } = renderChampSelect("pt_BR", null);
    expect(screen.queryByTestId("champ-mastery-pill")).not.toBeInTheDocument();

    rerender(
      <I18nProvider locale="pt_BR">
        <ChampSelectTab
          isActive={true}
          build={baseBuild}
          champSelect={baseChampSelect}
          summoner={null}
          loading={false}
          errorMsg={null}
          orderedSpells={[]}
          flashKey="D"
          selectedSpellPairIndex={0}
          selectedRunePageIndex={0}
          selectedBuildIndex={0}
          onFilterChange={vi.fn()}
          onSelectRunePage={vi.fn()}
          onInvertSpells={vi.fn()}
          onSelectSpellPair={vi.fn()}
          onSelectBuild={vi.fn()}
          championMastery={{ ...ahriMastery, champion_level: 0 }}
        />
      </I18nProvider>
    );

    expect(screen.queryByTestId("champ-mastery-pill")).not.toBeInTheDocument();
  });
});
