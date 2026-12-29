import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { I18nProvider } from "../../../i18n";
import type { PlayerProfile } from "../../../types";
import { ProfileTab } from "../ProfileTab";
import { MatchRowSummary } from "../MatchRowSummary";
import { mockProfile } from "./profileFixtures";

describe("FEAT-02.3 — MatchRowSummary champion portrait build shortcut", () => {
  it("opens the champion build directly from the match portrait without expanding the match (including with LCU offline)", async () => {
    const onOpenChampionBuild = vi.fn();
    const offlineProfile: PlayerProfile = {
      ...mockProfile,
      recent_matches: [
        {
          ...mockProfile.recent_matches[0],
          game_id: 4001,
          queue_id: 420,
          game_mode_key: "ranked_solo",
          game_mode_label: "Solo/Duo",
        },
        {
          ...mockProfile.recent_matches[5],
          game_id: 4002,
          queue_id: 450,
          game_mode_key: "aram",
          game_mode_label: "ARAM",
        },
        {
          ...mockProfile.recent_matches[0],
          game_id: 4003,
          queue_id: 1700,
          game_mode_key: "arena",
          game_mode_label: "Arena",
          champion_id: 157,
          champion_name: "Yasuo",
          champion_icon_url: "",
        },
      ],
    };

    render(
      <I18nProvider locale="pt_BR">
        <ProfileTab
          summoner={null}
          profile={offlineProfile}
          loading={false}
          errorMsg={null}
          onRefresh={vi.fn()}
          onOpenChampionBuild={onOpenChampionBuild}
          activeSubTab="matches"
        />
      </I18nProvider>
    );

    const rankedCard = await screen.findByTestId("match-item-4001");
    const rankedRowBtn = rankedCard.querySelector("button.match-row-btn")!;
    const rankedPortraitBtn = screen.getByTestId("match-champ-btn-4001");

    expect(rankedRowBtn).not.toContainElement(rankedPortraitBtn);
    expect(rankedPortraitBtn).toHaveAttribute("aria-label", "Abrir build de Ahri na Ranqueada");
    expect(rankedPortraitBtn).toHaveAttribute("title", "Abrir build de Ahri na Ranqueada");

    fireEvent.click(rankedPortraitBtn);
    expect(onOpenChampionBuild).toHaveBeenCalledTimes(1);
    expect(onOpenChampionBuild).toHaveBeenCalledWith({
      championId: 103,
      championName: "Ahri",
      championIconUrl: "https://ddragon.leagueoflegends.com/cdn/16.22.1/img/champion/Ahri.png",
      gameModeKey: "ranked_solo",
    });
    expect(rankedRowBtn).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByTestId("match-details-4001")).not.toBeInTheDocument();

    const aramPortraitBtn = screen.getByTestId("match-champ-btn-4002");
    expect(aramPortraitBtn).toHaveAttribute("aria-label", "Abrir build de Zed no ARAM");
    fireEvent.click(aramPortraitBtn);
    expect(onOpenChampionBuild).toHaveBeenLastCalledWith({
      championId: 238,
      championName: "Zed",
      championIconUrl: "https://ddragon.leagueoflegends.com/cdn/16.22.1/img/champion/Zed.png",
      gameModeKey: "aram",
    });

    const arenaPortraitBtn = screen.getByTestId("match-champ-btn-4003");
    expect(arenaPortraitBtn).toHaveAttribute("aria-label", "Abrir build de Yasuo na Arena");
    expect(arenaPortraitBtn).toHaveTextContent("Y");
    fireEvent.click(arenaPortraitBtn);
    expect(onOpenChampionBuild).toHaveBeenLastCalledWith({
      championId: 157,
      championName: "Yasuo",
      championIconUrl: "",
      gameModeKey: "arena",
    });

    fireEvent.click(rankedRowBtn);
    expect(rankedRowBtn).toHaveAttribute("aria-expanded", "true");
    expect(await screen.findByTestId("match-details-4001")).toBeInTheDocument();
  });

  it("renders a non-interactive portrait when onOpenChampionBuild is omitted or champion_id is invalid", () => {
    const onOpenChampionBuild = vi.fn();
    const { rerender } = render(
      <I18nProvider locale="en_US">
        <MatchRowSummary match={mockProfile.recent_matches[0]} />
      </I18nProvider>
    );

    expect(screen.queryByTestId(`match-champ-btn-${mockProfile.recent_matches[0].game_id}`)).not.toBeInTheDocument();
    expect(screen.getByAltText("Ahri")).toBeInTheDocument();

    rerender(
      <I18nProvider locale="en_US">
        <MatchRowSummary
          match={{ ...mockProfile.recent_matches[0], champion_id: 0 }}
          onOpenChampionBuild={onOpenChampionBuild}
        />
      </I18nProvider>
    );

    expect(screen.queryByTestId(`match-champ-btn-${mockProfile.recent_matches[0].game_id}`)).not.toBeInTheDocument();
  });
});
