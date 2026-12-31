import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { AramTab } from "../features/aram/AramTab";
import { mockMayhemChampions } from "../features/aram/__tests__/aramFixtures";
import loadingSkeletonCss from "../styles/loading-skeleton.css?raw";
import shellViewportPowerCss from "../styles/shell-viewport-power.css?raw";

describe("ARAM Mayhem augments loading animation", () => {
  it("renders spinner, loading dots, and skeleton blocks without inline styles blocking animation", () => {
    render(
      <AramTab
        isActive={true}
        mode={{ savedMode: "aram_mayhem", showChooser: false, onSelectMode: vi.fn() }}
        tierList={{
          lists: { aram_mayhem: mockMayhemChampions },
          loading: { aram_mayhem: false },
          errors: {},
          onRetry: vi.fn(),
        }}
        mayhem={{
          selectedChampionKey: "ahri",
          augmentsByChampion: {},
          augmentsLoading: true,
          augmentsError: null,
          onSelectChampion: vi.fn(),
          onRetryAugments: vi.fn(),
        }}
      />
    );

    const loadingShell = screen.getByTestId("aram-augments-loading");
    expect(loadingShell).toHaveClass("loading-skeleton-shell");

    const spinner = loadingShell.querySelector(".spinner") as HTMLElement;
    expect(spinner).toBeInTheDocument();
    expect(spinner.style.animation).toBe("");
    expect(spinner.style.animationName).toBe("");
    expect(spinner.style.animationPlayState).toBe("");

    const dots = Array.from(
      screen.getByTestId("aram-augments-loading-dots").querySelectorAll<HTMLElement>(".loading-dot")
    );
    expect(dots).toHaveLength(3);
    for (const dot of dots) {
      expect(dot.style.animation).toBe("");
      expect(dot.style.animationName).toBe("");
      expect(dot.style.animationPlayState).toBe("");
    }

    const skeleton = screen.getByTestId("aram-augments-skeleton");
    expect(skeleton).toHaveAttribute("aria-hidden", "true");
    const skeletonRows = skeleton.querySelectorAll(".skeleton-augment-row");
    expect(skeletonRows).toHaveLength(5);

    const skeletonBlocks = Array.from(skeleton.querySelectorAll<HTMLElement>(".skeleton-block"));
    expect(skeletonBlocks.length).toBeGreaterThanOrEqual(5);
    for (const block of skeletonBlocks) {
      expect(block.style.animation).toBe("");
      expect(block.style.animationName).toBe("");
      expect(block.style.animationPlayState).toBe("");
      expect(block.style.display).not.toBe("none");
    }
  });

  it("keeps skeletonShimmer GPU-promoted and crisp while preserving pauses for inactive/minimized states", () => {
    expect(loadingSkeletonCss).toMatch(
      /\.skeleton-block::after\s*\{[^}]*will-change:\s*transform;[^}]*animation:\s*skeletonShimmer\s+1\.35s\s+linear\s+infinite;/
    );
    expect(loadingSkeletonCss).toContain("@keyframes skeletonPulse");
    expect(loadingSkeletonCss).toContain("@keyframes loadingDotPulse");

    // Inactive tabs and minimized/in-game mode stay fully paused and hidden
    expect(shellViewportPowerCss).toMatch(
      /\.tab-content\.inactive-tab\s+\.idle-spinner-ring,[\s\S]*?\.tab-content\.inactive-tab\s+\.skeleton-block::after\s*\{\s*display:\s*none\s*!important;\s*\}/
    );
    expect(shellViewportPowerCss).toMatch(
      /\.app-minimized\s+\.idle-spinner-ring,[\s\S]*?\.app-minimized\s+\.skeleton-block::after,[\s\S]*?display:\s*none\s*!important;/
    );

    // Active loading shells stay perceptibly animated in reduced-motion, unfocused, and software modes
    expect(shellViewportPowerCss).toContain(
      "@media (prefers-reduced-motion: reduce)"
    );
    expect(shellViewportPowerCss).toMatch(
      /html:not\(\.app-minimized\)\s+\.container:not\(\.app-minimized\)\s+\.tab-content\.active-tab\s+\.loading-skeleton-shell\s+\.spinner\s*\{\s*animation:\s*spin\s+1\.6s\s+linear\s+infinite\s*!important;/
    );
    expect(shellViewportPowerCss).toMatch(
      /html\.app-unfocused:not\(\.app-minimized\)\s+\.container:not\(\.app-minimized\)\s+\.tab-content\.active-tab\s+\.loading-skeleton-shell\s+\.skeleton-block::after\s*\{\s*animation:\s*skeletonPulse\s+1\.8s\s+ease-in-out\s+infinite\s*!important;/
    );
    expect(shellViewportPowerCss).toMatch(
      /html\.gpu-effects-disabled:not\(\.app-minimized\)\s+\.container:not\(\.app-minimized\)\s+\.tab-content\.active-tab\s+\.skeleton-block::after\s*\{\s*animation:\s*skeletonPulse\s+1\.8s\s+ease-in-out\s+infinite\s*!important;/
    );
  });
});
