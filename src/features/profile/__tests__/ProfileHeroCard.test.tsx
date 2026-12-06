import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { I18nProvider } from "../../../i18n";
import { ProfileHeroCard } from "../ProfileHeroCard";
import { mockProfile, mockSummoner } from "./profileFixtures";

describe("MIN-03 — ProfileHeroCard Riot ID copy & background skin badge", () => {
  const originalClipboard = navigator.clipboard;

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    Object.defineProperty(navigator, "clipboard", {
      value: originalClipboard,
      configurable: true,
    });
  });

  it("copies gameName#tagLine on click, shows localized Copiado!/Copied! feedback briefly, and resets", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    const { rerender } = render(
      <I18nProvider locale="pt_BR">
        <ProfileHeroCard
          summoner={mockSummoner}
          displaySummoner={mockSummoner}
          profile={mockProfile}
          loading={false}
          onRefresh={vi.fn()}
        />
      </I18nProvider>
    );

    const copyBtn = screen.getByTestId("copy-riot-id-btn");
    expect(screen.queryByTestId("profile-riot-id-copied")).not.toBeInTheDocument();

    await act(async () => {
      fireEvent.click(copyBtn);
      await Promise.resolve();
    });

    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText).toHaveBeenCalledWith("Schuma#BR1");
    expect(screen.getByTestId("profile-riot-id-copied")).toHaveTextContent("Copiado!");

    await act(async () => {
      vi.advanceTimersByTime(1800);
    });
    expect(screen.queryByTestId("profile-riot-id-copied")).not.toBeInTheDocument();

    rerender(
      <I18nProvider locale="en_US">
        <ProfileHeroCard
          summoner={{ ...mockSummoner, tagLine: "" }}
          displaySummoner={{ ...mockSummoner, tagLine: "" }}
          profile={mockProfile}
          loading={false}
          onRefresh={vi.fn()}
        />
      </I18nProvider>
    );

    await act(async () => {
      fireEvent.click(screen.getByTestId("copy-riot-id-btn"));
      await Promise.resolve();
    });

    expect(writeText).toHaveBeenLastCalledWith("Schuma");
    expect(screen.getByTestId("profile-riot-id-copied")).toHaveTextContent("Copied!");
  });

  it("fails silently when clipboard API is unavailable or rejects", async () => {
    const writeText = vi.fn().mockRejectedValue(new Error("Clipboard blocked"));
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    render(
      <I18nProvider locale="pt_BR">
        <ProfileHeroCard
          summoner={mockSummoner}
          displaySummoner={mockSummoner}
          profile={mockProfile}
          loading={false}
          onRefresh={vi.fn()}
        />
      </I18nProvider>
    );

    await act(async () => {
      fireEvent.click(screen.getByTestId("copy-riot-id-btn"));
      await Promise.resolve();
    });

    expect(screen.queryByTestId("profile-riot-id-copied")).not.toBeInTheDocument();
  });

  it("renders profile.background_skin_name in .profile-skin-badge only when non-empty", () => {
    const { rerender } = render(
      <I18nProvider locale="pt_BR">
        <ProfileHeroCard
          summoner={mockSummoner}
          displaySummoner={mockSummoner}
          profile={mockProfile}
          loading={false}
          onRefresh={vi.fn()}
        />
      </I18nProvider>
    );

    const badge = screen.getByTestId("profile-skin-badge");
    expect(badge).toHaveClass("profile-skin-badge");
    expect(badge).toHaveTextContent("Ahri Florescer Espiritual");

    rerender(
      <I18nProvider locale="pt_BR">
        <ProfileHeroCard
          summoner={mockSummoner}
          displaySummoner={mockSummoner}
          profile={{ ...mockProfile, background_skin_name: "   " }}
          loading={false}
          onRefresh={vi.fn()}
        />
      </I18nProvider>
    );

    expect(screen.queryByTestId("profile-skin-badge")).not.toBeInTheDocument();

    rerender(
      <I18nProvider locale="pt_BR">
        <ProfileHeroCard
          summoner={mockSummoner}
          displaySummoner={mockSummoner}
          profile={null}
          loading={false}
          onRefresh={vi.fn()}
        />
      </I18nProvider>
    );

    expect(screen.queryByTestId("profile-skin-badge")).not.toBeInTheDocument();
  });
});
