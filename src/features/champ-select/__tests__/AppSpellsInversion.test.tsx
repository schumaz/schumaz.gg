import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, act, within } from "@testing-library/react";
import App from "../../../App";
import { invoke } from "@tauri-apps/api/core";
import { defaultAppInvokeMock, mockAhriBuild, resetMockAppSettings } from "../../../__tests__/appTestFixtures";
import type { ChampionBuild } from "../../../types";

let eventListeners: Record<string, (event: { payload: unknown }) => void> = {};

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn().mockImplementation((cmd: string, args?: Record<string, unknown>) =>
    defaultAppInvokeMock(cmd, args)
  ),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn().mockImplementation((event: string, cb: (payload: unknown) => void) => {
    eventListeners[event] = cb;
    return Promise.resolve(() => {
      delete eventListeners[event];
    });
  }),
}));

const mockNoFlashBuild: ChampionBuild = {
  ...mockAhriBuild,
  champion_id: 120,
  champion_name: "Hecarim",
  active_position: "jungle",
  spell1_id: 6,
  spell2_id: 11,
  spells: [
    { id: 6, name: "Fantasma", icon_url: "ghost.png" },
    { id: 11, name: "Golpear", icon_url: "smite.png" },
  ],
  spell_options: [
    {
      spell1_id: 6,
      spell2_id: 11,
      play: 42000,
      win: 22100,
      pick_rate: 78.4,
      spells: [
        { id: 6, name: "Fantasma", icon_url: "ghost.png" },
        { id: 11, name: "Golpear", icon_url: "smite.png" },
      ],
    },
  ],
};

async function renderWithBuild(build: ChampionBuild, waitForTestId = "spells-card") {
  render(<App />);
  await waitFor(() => {
    expect(eventListeners["recommended-build"]).toBeDefined();
  });
  act(() => {
    eventListeners["recommended-build"]({ payload: build });
  });
  await waitFor(() => {
    expect(screen.getByTestId(waitForTestId)).toBeInTheDocument();
  });
}

describe("App — Summoner Spells Inversion (MAX-08)", () => {
  beforeEach(() => {
    eventListeners = {};
    localStorage.clear();
    resetMockAppSettings();
    vi.clearAllMocks();
  });

  it("toggles global flashKey when inverting a pair that includes Flash", async () => {
    await renderWithBuild(mockAhriBuild);

    const invertBtn = screen.getByTestId("invert-spells-btn");
    await act(async () => {
      fireEvent.click(invertBtn);
    });

    const items = within(screen.getByTestId("spell-pair-btn-0")).getAllByText(/Flash|Incendiar/);
    expect(items.map((el) => el.textContent)).toEqual(["Incendiar", "Flash"]);
    expect(invoke).toHaveBeenCalledWith("sync_user_preferences", {
      preferences: expect.objectContaining({ flashKey: "F" }),
    }, undefined);
    expect(invoke).toHaveBeenCalledWith("inject_summoner_spells", {
      spell1Id: 14,
      spell2Id: 4,
      championId: 103,
    }, undefined);
  });

  it("inverts Ghost + Smite locally without mutating global flashKey", async () => {
    await renderWithBuild(mockNoFlashBuild);

    const pairCard = () => screen.getByTestId("spell-pair-btn-0");
    expect(within(pairCard()).getAllByText(/Fantasma|Golpear/).map((el) => el.textContent)).toEqual([
      "Fantasma",
      "Golpear",
    ]);

    const invertBtn = screen.getByTestId("invert-spells-btn");
    await act(async () => {
      fireEvent.click(invertBtn);
    });

    expect(within(pairCard()).getAllByText(/Fantasma|Golpear/).map((el) => el.textContent)).toEqual([
      "Golpear",
      "Fantasma",
    ]);
    expect(invoke).toHaveBeenCalledWith("inject_summoner_spells", {
      spell1Id: 11,
      spell2Id: 6,
      championId: 120,
    }, undefined);
    expect(invoke).not.toHaveBeenCalledWith("sync_user_preferences", expect.anything(), undefined);

    await act(async () => {
      fireEvent.click(invertBtn);
    });

    expect(within(pairCard()).getAllByText(/Fantasma|Golpear/).map((el) => el.textContent)).toEqual([
      "Fantasma",
      "Golpear",
    ]);
    expect(invoke).toHaveBeenCalledWith("inject_summoner_spells", {
      spell1Id: 6,
      spell2Id: 11,
      championId: 120,
    }, undefined);
    expect(invoke).not.toHaveBeenCalledWith("sync_user_preferences", expect.anything(), undefined);

    fireEvent.click(screen.getByRole("button", { name: /^configurações$/i }));
    expect(await screen.findByRole("button", { name: "D" })).toHaveClass("active");
    expect(screen.getByRole("button", { name: "F" })).not.toHaveClass("active");
  });

  it("does not inject spells on flashKey change when build has supports_spells === false", async () => {
    await renderWithBuild({ ...mockAhriBuild, supports_spells: false }, "champ-hero");

    expect(screen.queryByTestId("spells-card")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^configurações$/i }));
    const flashFBtn = await screen.findByRole("button", { name: "F" });
    await act(async () => {
      fireEvent.click(flashFBtn);
    });

    expect(invoke).toHaveBeenCalledWith("sync_user_preferences", {
      preferences: expect.objectContaining({ flashKey: "F" }),
    }, undefined);
    expect(invoke).not.toHaveBeenCalledWith("inject_summoner_spells", expect.anything(), undefined);
  });
});
