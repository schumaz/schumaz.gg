import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { I18nProvider } from "../../../i18n";
import { DEFAULT_PREFERENCES } from "../../../types";
import { SettingsCacheSubsection } from "../SettingsCacheSubsection";
import { SettingsTab } from "../SettingsTab";

describe("SettingsTab — Reset Favorites action & confirmation modal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
  });

  it("disables the reset button when there are no favorites", () => {
    render(
      <SettingsCacheSubsection
        favoritesCount={0}
        onResetFavorites={vi.fn()}
      />
    );

    const resetBtn = screen.getByTestId("settings-favorites-reset-btn");
    expect(resetBtn).toBeDisabled();
    expect(resetBtn).toHaveTextContent("Resetar favoritos");
  });

  it("opens accessible confirmation modal with exact singular/plural count and supports cancel/escape/backdrop", async () => {
    const onReset = vi.fn();

    const { rerender } = render(
      <SettingsCacheSubsection
        favoritesCount={1}
        onResetFavorites={onReset}
      />
    );

    const resetBtn = screen.getByTestId("settings-favorites-reset-btn");
    expect(resetBtn).toBeEnabled();
    fireEvent.click(resetBtn);

    const modal = await screen.findByTestId("reset-favorites-modal");
    expect(modal).toHaveAttribute("role", "dialog");
    expect(modal).toHaveAttribute("aria-modal", "true");
    expect(modal).toHaveAttribute("aria-labelledby", "reset-favorites-modal-title");
    expect(modal).toHaveAttribute("aria-describedby", "reset-favorites-modal-desc");
    expect(modal).toHaveTextContent("Resetar favoritos?");
    expect(modal).toHaveTextContent("remover 1 campeão dos favoritos");

    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByTestId("reset-favorites-modal")).not.toBeInTheDocument();
    expect(onReset).not.toHaveBeenCalled();

    fireEvent.click(resetBtn);
    fireEvent.click(screen.getByTestId("reset-favorites-modal-backdrop"));
    expect(screen.queryByTestId("reset-favorites-modal")).not.toBeInTheDocument();
    expect(onReset).not.toHaveBeenCalled();

    fireEvent.click(resetBtn);
    fireEvent.click(screen.getByTestId("reset-favorites-cancel-btn"));
    expect(screen.queryByTestId("reset-favorites-modal")).not.toBeInTheDocument();
    expect(onReset).not.toHaveBeenCalled();

    rerender(
      <I18nProvider locale="en_US">
        <SettingsCacheSubsection
          favoritesCount={3}
          onResetFavorites={onReset}
        />
      </I18nProvider>
    );

    const enResetBtn = screen.getByTestId("settings-favorites-reset-btn");
    expect(enResetBtn).toHaveTextContent("Reset favorites");
    fireEvent.click(enResetBtn);
    expect(screen.getByTestId("reset-favorites-modal")).toHaveTextContent(
      "remove 3 champions from favorites"
    );

    fireEvent.click(screen.getByTestId("reset-favorites-confirm-btn"));
    expect(screen.queryByTestId("reset-favorites-modal")).not.toBeInTheDocument();
    expect(onReset).toHaveBeenCalledTimes(1);
  });

  it("wires favorites reset through SettingsTab and closes modal when inactive", async () => {
    const onReset = vi.fn();

    const { rerender } = render(
      <SettingsTab
        isActive={true}
        preferences={DEFAULT_PREFERENCES}
        onUpdatePreference={vi.fn()}
        favorites={{ count: 2, onResetFavorites: onReset }}
      />
    );

    const resetBtn = screen.getByTestId("settings-favorites-reset-btn");
    expect(resetBtn).toBeEnabled();
    fireEvent.click(resetBtn);
    expect(await screen.findByTestId("reset-favorites-modal")).toHaveTextContent(
      "remover 2 campeões dos favoritos"
    );

    rerender(
      <SettingsTab
        isActive={false}
        preferences={DEFAULT_PREFERENCES}
        onUpdatePreference={vi.fn()}
        favorites={{ count: 2, onResetFavorites: onReset }}
      />
    );
    expect(screen.queryByTestId("reset-favorites-modal")).not.toBeInTheDocument();
    expect(onReset).not.toHaveBeenCalled();
  });
});
