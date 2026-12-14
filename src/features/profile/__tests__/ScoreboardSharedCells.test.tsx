import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { I18nProvider } from "../../../i18n";
import { ScoreboardPlayerName } from "../ScoreboardSharedCells";
import { makeScoreboardParticipant } from "./scoreboardFixtures";

describe("FEAT-02.1 — ScoreboardPlayerName Riot ID copy", () => {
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

  it("copies participant Nome#Tag on click, shows localized Copiado!/Copied! feedback briefly, and resets", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    const participant = makeScoreboardParticipant({
      participant_id: 4,
      riot_id_name: "Faker",
      riot_id_tag: "KR1",
    });

    const { rerender } = render(
      <I18nProvider locale="pt_BR">
        <ScoreboardPlayerName participant={participant} />
      </I18nProvider>
    );

    const copyBtn = screen.getByTestId("scoreboard-copy-riot-id-4");
    expect(copyBtn).toHaveAttribute("title", "Clique para copiar Faker#KR1");
    expect(copyBtn).toHaveAttribute("aria-label", "Copiar Riot ID Faker#KR1");
    expect(screen.queryByTestId("scoreboard-riot-id-copied-4")).not.toBeInTheDocument();

    await act(async () => {
      fireEvent.click(copyBtn);
      await Promise.resolve();
    });

    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText).toHaveBeenCalledWith("Faker#KR1");
    expect(screen.getByTestId("scoreboard-riot-id-copied-4")).toHaveTextContent("Copiado!");

    await act(async () => {
      vi.advanceTimersByTime(1800);
    });
    expect(screen.queryByTestId("scoreboard-riot-id-copied-4")).not.toBeInTheDocument();

    rerender(
      <I18nProvider locale="en_US">
        <ScoreboardPlayerName participant={{ ...participant, riot_id_tag: "" }} />
      </I18nProvider>
    );

    const enCopyBtn = screen.getByTestId("scoreboard-copy-riot-id-4");
    expect(enCopyBtn).toHaveAttribute("title", "Click to copy Faker");
    expect(enCopyBtn).toHaveAttribute("aria-label", "Copy Riot ID Faker");

    await act(async () => {
      fireEvent.click(enCopyBtn);
      await Promise.resolve();
    });

    expect(writeText).toHaveBeenLastCalledWith("Faker");
    expect(screen.getByTestId("scoreboard-riot-id-copied-4")).toHaveTextContent("Copied!");
  });

  it("fails silently when clipboard write rejects", async () => {
    const writeText = vi.fn().mockRejectedValue(new Error("Clipboard blocked"));
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    render(
      <I18nProvider locale="pt_BR">
        <ScoreboardPlayerName participant={makeScoreboardParticipant({ participant_id: 2 })} />
      </I18nProvider>
    );

    await act(async () => {
      fireEvent.click(screen.getByTestId("scoreboard-copy-riot-id-2"));
      await Promise.resolve();
    });

    expect(screen.queryByTestId("scoreboard-riot-id-copied-2")).not.toBeInTheDocument();
  });
});
