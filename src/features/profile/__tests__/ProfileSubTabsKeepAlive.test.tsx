import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { I18nProvider } from "../../../i18n";
import { focusActiveSearchInput } from "../../../components/ui/searchInputFocus";
import { ProfileTab } from "../ProfileTab";
import profileTabCss from "../ProfileTab.css?raw";
import { mockProfile, mockSummoner } from "./profileFixtures";
import { make5v5ScoreboardDetail } from "./scoreboardFixtures";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  convertFileSrc: vi.fn((p: string, proto = "asset") => `${proto}://localhost/${p}`),
}));

describe("MAX-09.1 — Profile sub-tabs lazy-mount keep-alive", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("mounts sub-tabs lazily, preserves DOM/filters/scoreboard cache across switches, and targets only the visible SearchInput", async () => {
    vi.mocked(invoke).mockResolvedValue(make5v5ScoreboardDetail(1000));

    const { rerender } = render(
      <I18nProvider locale="pt_BR">
        <ProfileTab
          summoner={mockSummoner}
          profile={mockProfile}
          loading={false}
          errorMsg={null}
          onRefresh={vi.fn()}
          favoriteChampionIds={new Set([103])}
        />
      </I18nProvider>
    );

    // Only Overview mounts initially; Matches & Masteries remain unmounted until first visit
    const overviewPanel = screen.getByTestId("profile-subpanel-overview");
    expect(overviewPanel).not.toHaveAttribute("hidden");
    expect(overviewPanel).not.toHaveAttribute("aria-hidden");
    expect(screen.queryByTestId("profile-subpanel-matches")).not.toBeInTheDocument();
    expect(screen.queryByTestId("profile-subpanel-masteries")).not.toBeInTheDocument();

    // Visit Matches: mounts lazily, parks Overview with hidden + aria-hidden, keeps Masteries unmounted
    fireEvent.click(screen.getByTestId("profile-subtab-matches"));
    const matchesPanel = screen.getByTestId("profile-subpanel-matches");
    const matchesView = await screen.findByTestId("profile-matches-fullwidth");
    expect(matchesPanel).not.toHaveAttribute("hidden");
    expect(overviewPanel).toHaveAttribute("hidden");
    expect(overviewPanel).toHaveAttribute("aria-hidden", "true");
    expect(screen.queryByTestId("profile-subpanel-masteries")).not.toBeInTheDocument();

    // Expand match 1000 (loads scoreboard once) and focus Matches search input
    fireEvent.click(screen.getByTestId("match-item-1000").querySelector("button.match-row-btn")!);
    await waitFor(() => expect(screen.getByTestId("match-details-1000")).toBeInTheDocument());
    expect(invoke).toHaveBeenCalledWith("get_match_scoreboard_detail", { gameId: 1000 });
    expect(invoke).toHaveBeenCalledTimes(1);

    const matchesSearch = screen.getByLabelText("Filtrar partidas por campeão") as HTMLInputElement;
    expect(focusActiveSearchInput()).toBe(true);
    expect(document.activeElement).toBe(matchesSearch);

    // Visit Masteries: blurs hidden Matches input, parks Matches, mounts Masteries lazily
    fireEvent.click(screen.getByTestId("profile-subtab-masteries"));
    const masteriesPanel = screen.getByTestId("profile-subpanel-masteries");
    const masteriesView = await screen.findByTestId("profile-masteries-view");
    expect(document.activeElement).not.toBe(matchesSearch);
    expect(masteriesPanel).not.toHaveAttribute("hidden");
    expect(matchesPanel).toHaveAttribute("hidden");
    expect(matchesPanel).toHaveAttribute("aria-hidden", "true");

    // Mutate Masteries local search/filter/sort state and verify focusActiveSearchInput skips hidden Matches input
    const masteriesSearch = screen.getByLabelText("Buscar campeão por nome") as HTMLInputElement;
    expect(focusActiveSearchInput()).toBe(true);
    expect(document.activeElement).toBe(masteriesSearch);

    fireEvent.change(masteriesSearch, { target: { value: "Ahri" } });
    fireEvent.click(screen.getByTestId("masteries-filter-favorites"));
    fireEvent.click(screen.getByTestId("masteries-sort-level"));

    // Return to Overview: both Matches & Masteries stay parked and focusActiveSearchInput returns false
    fireEvent.click(screen.getByTestId("profile-subtab-overview"));
    expect(screen.getByTestId("profile-subpanel-overview")).toBe(overviewPanel);
    expect(overviewPanel).not.toHaveAttribute("hidden");
    expect(matchesPanel).toHaveAttribute("hidden");
    expect(masteriesPanel).toHaveAttribute("hidden");
    expect(document.activeElement).not.toBe(masteriesSearch);
    expect(focusActiveSearchInput()).toBe(false);

    // Return to Matches: same DOM node, expanded match preserved, and zero extra IPC scoreboard fetch
    fireEvent.click(screen.getByTestId("profile-subtab-matches"));
    expect(screen.getByTestId("profile-matches-fullwidth")).toBe(matchesView);
    expect(screen.getByTestId("match-details-1000")).toBeInTheDocument();
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(focusActiveSearchInput()).toBe(true);
    expect(document.activeElement).toBe(matchesSearch);

    // Return to Masteries: same DOM node and preserved search/filter/sort state
    fireEvent.click(screen.getByTestId("profile-subtab-masteries"));
    expect(screen.getByTestId("profile-masteries-view")).toBe(masteriesView);
    expect(masteriesSearch).toHaveValue("Ahri");
    expect(screen.getByTestId("masteries-filter-favorites")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("masteries-sort-level")).toHaveAttribute("aria-pressed", "true");

    // Switching account unmounts hidden sub-tabs and resets Masteries state cleanly
    const otherSummoner = { ...mockSummoner, summonerId: 777000, gameName: "Other" };
    rerender(
      <I18nProvider locale="pt_BR">
        <ProfileTab
          summoner={otherSummoner}
          profile={{ ...mockProfile, summoner: otherSummoner }}
          loading={false}
          errorMsg={null}
          onRefresh={vi.fn()}
          favoriteChampionIds={new Set([103])}
        />
      </I18nProvider>
    );

    expect(screen.queryByTestId("profile-subpanel-overview")).not.toBeInTheDocument();
    expect(screen.queryByTestId("profile-subpanel-matches")).not.toBeInTheDocument();
    expect(screen.getByTestId("profile-subpanel-masteries")).not.toHaveAttribute("hidden");
    expect(screen.getByLabelText("Buscar campeão por nome")).toHaveValue("");
    expect(screen.getByTestId("masteries-filter-all")).toHaveAttribute("aria-pressed", "true");
  });

  it("parks hidden profile subpanels with content-visibility: hidden without display: none so scroll offsets survive", () => {
    expect(profileTabCss).toMatch(
      /\.profile-subtab-stage\[hidden\]\s*\{[^}]*display:\s*flex;[^}]*content-visibility:\s*hidden;/
    );
    expect(profileTabCss).toMatch(
      /\.profile-subtab-stage\[hidden\]\s+\.card::before\s*\{[^}]*backdrop-filter:\s*none\s*!important;/
    );
  });
});
