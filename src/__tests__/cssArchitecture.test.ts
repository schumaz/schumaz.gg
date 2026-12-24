// @ts-expect-error type error without @types/node package
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

function collectFiles(dir: string, predicate: (filePath: string) => boolean): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = `${dir}/${entry.name}`;
    if (entry.isDirectory()) {
      results.push(...collectFiles(fullPath, predicate));
    } else if (entry.isFile() && predicate(fullPath)) {
      results.push(fullPath);
    }
  }
  return results;
}

function countLines(content: string): number {
  const lines = content.split(/\r?\n/);
  if (lines[lines.length - 1] === "") lines.pop();
  return lines.length;
}

describe("MED-01 Modular CSS Architecture & Tokenization", () => {
  it("centralizes all CSS imports in src/App.css and removes direct CSS imports from components", () => {
    const appCss = readFileSync("src/App.css", "utf8") as string;
    const importedPaths = Array.from(appCss.matchAll(/@import\s+"\.\/([^"]+\.css)";/g)).map(
      (match) => `src/${match[1]}`
    );

    const allCssFiles = collectFiles("src", (p) => p.endsWith(".css") && p !== "src/App.css").sort();
    expect([...importedPaths].sort()).toEqual(allCssFiles);
    expect(importedPaths[importedPaths.length - 1]).toBe("src/styles/navigation-dock.css");

    const sourceFiles = collectFiles(
      "src",
      (p) => (p.endsWith(".ts") || p.endsWith(".tsx")) && !p.includes("__tests__") && !p.includes(".test.")
    );
    const directCssImporters = sourceFiles.filter((filePath) => {
      const content = readFileSync(filePath, "utf8") as string;
      return /import\s+["'][^"']+\.css["']/.test(content);
    });
    expect(directCssImporters).toEqual(["src/App.tsx"]);
  });

  it("removes all [data-testid] selectors from CSS and :nth-child(5) coupling from MatchScoreboard.css", () => {
    const cssFiles = collectFiles("src", (p) => p.endsWith(".css"));
    for (const filePath of cssFiles) {
      const content = readFileSync(filePath, "utf8") as string;
      expect(content, `${filePath} must not contain [data-testid] CSS selectors`).not.toContain(
        "[data-testid"
      );
    }

    const scoreboardCss = readFileSync("src/features/profile/MatchScoreboard.css", "utf8") as string;
    expect(scoreboardCss).not.toContain(":nth-child(5)");
    expect(scoreboardCss).toContain(".sb-col-vision");
  });

  it("unifies match loadout/item slots via --slot-size custom properties", () => {
    const slotsCss = readFileSync("src/features/profile/MatchLoadoutSlots.css", "utf8") as string;
    const matchesCss = readFileSync("src/features/profile/ProfileMatches.css", "utf8") as string;
    const scoreboardCss = readFileSync("src/features/profile/MatchScoreboard.css", "utf8") as string;

    expect(slotsCss).toContain("--slot-size");
    expect(matchesCss).toContain("var(--slot-size");
    expect(scoreboardCss).toMatch(/\.match-scoreboard-drawer\s*\{[^}]*--slot-size:\s*clamp\(19px,/);
  });

  it("scales root typography, icons, and titles proportionally beyond 1280x720 via viewport tokens", () => {
    const tokensCss = readFileSync("src/styles/tokens-shell.css", "utf8") as string;
    const itemBlocksCss = readFileSync("src/components/ui/ItemBlocks.css", "utf8") as string;
    const runeTreeCss = readFileSync("src/components/ui/RuneTree.css", "utf8") as string;
    const spellsBarCss = readFileSync("src/components/ui/SpellsBar.css", "utf8") as string;
    const tierListCss = readFileSync("src/styles/TierListShared.css", "utf8") as string;
    const rankedCss = readFileSync("src/features/ranked/RankedTab.css", "utf8") as string;

    expect(tokensCss).toContain("--ui-vp-unit");
    expect(tokensCss).toContain("--ui-grow");
    expect(tokensCss).toMatch(/font-size:\s*clamp\(14px,/);
    expect(tokensCss).toContain("--icon-item-size:");
    expect(tokensCss).toContain("--icon-rune-keystone-size:");
    expect(tokensCss).toContain("--icon-champ-row-size:");
    expect(itemBlocksCss).toContain("var(--icon-item-size)");
    expect(runeTreeCss).toContain("var(--icon-rune-keystone-size)");
    expect(spellsBarCss).toContain("var(--icon-spell-size)");
    expect(tierListCss).toContain("var(--icon-champ-row-size)");
    expect(rankedCss).toContain("var(--icon-lane-size)");
  });

  it("keeps modularized stylesheets within <= 450 lines and isolated by domain owner", () => {
    const caps = [
      "src/features/profile/ProfileTab.css",
      "src/features/aram/AramTab.css",
      "src/features/settings/SettingsTab.css",
      "src/styles/loading-skeleton.css",
    ];
    for (const filePath of caps) {
      const content = readFileSync(filePath, "utf8") as string;
      expect(countLines(content), `${filePath} exceeded 450 lines`).toBeLessThanOrEqual(450);
    }

    const profileCss = readFileSync("src/features/profile/ProfileTab.css", "utf8") as string;
    expect(profileCss).not.toContain(".blur-range-slider");
    expect(profileCss).not.toContain(".settings-modal-");
    expect(profileCss).not.toContain(".patch-protection-");

    const aramCss = readFileSync("src/features/aram/AramTab.css", "utf8") as string;
    expect(aramCss).not.toContain(".aram-search-");
    expect(aramCss).not.toContain(".aram-tier-pill");

    const skeletonCss = readFileSync("src/styles/loading-skeleton.css", "utf8") as string;
    expect(skeletonCss).not.toContain(".language-onboarding-");
    expect(skeletonCss).not.toContain(".settings-language-");
  });

  it("isolates profile backdrop blur, suspends blur during tab transitions, and uses compositor-only hover layers", () => {
    const profileCss = readFileSync("src/features/profile/ProfileTab.css", "utf8") as string;
    const shellViewportPowerCss = readFileSync(
      "src/styles/shell-viewport-power.css",
      "utf8"
    ) as string;
    const cardsCss = readFileSync("src/styles/cards-controls.css", "utf8") as string;
    const dockCss = readFileSync("src/styles/navigation-dock.css", "utf8") as string;
    const tierListCss = readFileSync("src/styles/TierListShared.css", "utf8") as string;
    const matchesCss = readFileSync("src/features/profile/ProfileMatches.css", "utf8") as string;
    const heroCss = readFileSync("src/features/profile/ProfileHeroCard.css", "utf8") as string;
    const aramMayhemCss = readFileSync("src/features/aram/AramMayhem.css", "utf8") as string;

    expect(profileCss).toMatch(
      /\.profile-view:not\(\.profile-blur-off\)\s+\.card:not\(\.idle-card\)::before\s*\{[^}]*contain:\s*layout paint;[^}]*backdrop-filter:\s*blur\(/
    );
    expect(profileCss).toMatch(
      /\.profile-wallpaper-img\s*\{[^}]*filter:\s*blur\(1px\)\s+saturate\(1\.05\);/
    );
    expect(profileCss).toMatch(
      /\.gpu-effects-disabled\s+\.profile-wallpaper-img\s*\{[^}]*filter:\s*none\s*!important;/
    );
    expect(shellViewportPowerCss).toMatch(
      /\.tab-content\.inactive-tab\s+\.card::before,\s*\.tabs-viewport\[data-transition-dir\]\s+\.tab-content\s+\.card::before\s*\{[^}]*backdrop-filter:\s*none\s*!important;/
    );
    expect(shellViewportPowerCss).not.toMatch(/\.tabs-viewport\[data-transition-dir\]\s+\.tab-content\s+\*/);
    expect(shellViewportPowerCss).toContain(".gpu-effects-disabled .card::before");

    expect(matchesCss).not.toMatch(/transition:\s*all\b/);
    expect(heroCss).not.toMatch(/transition:\s*all\b/);
    expect(cardsCss).toMatch(/\.card::after\s*\{[^}]*transition:\s*opacity\b/);
    expect(dockCss).toMatch(/\.floating-dock::before\s*\{[^}]*transition:\s*opacity\b/);
    expect(dockCss).not.toMatch(/\.dock-icon-img\s*\{[^}]*\bfilter:/);

    expect(tierListCss).toMatch(/\.tierlist-champ-row\s*\{[^}]*contain:\s*layout style paint;/);
    expect(matchesCss).toMatch(/\.match-card\s*\{[^}]*contain:\s*layout style paint;/);
    expect(aramMayhemCss).toMatch(/\.aram-mayhem-champ-row\s*\{[^}]*contain:\s*layout style paint;/);
    expect(aramMayhemCss).toMatch(/\.aram-augment-row\s*\{[^}]*contain:\s*layout style paint;/);
  });

  it("truncates update pill below 960px, scales Tooltip with max-height, and scales skill key badges in em", () => {
    const shellHeaderCss = readFileSync("src/styles/shell-header.css", "utf8") as string;
    const tooltipCss = readFileSync("src/components/ui/Tooltip.css", "utf8") as string;
    const skillOrderCss = readFileSync("src/components/ui/SkillOrderCard.css", "utf8") as string;

    expect(shellHeaderCss).toMatch(/\.update-pill\s*\{[^}]*min-width:\s*0;/);
    expect(shellHeaderCss).toMatch(/@media\s*\(max-width:\s*960px\)\s*\{[^}]*\.update-pill\s*\{[^}]*min-width:\s*0;/);
    expect(shellHeaderCss).toMatch(/\.update-pill-action\s*>\s*span:not\(\.update-pill-dot\)\s*\{[^}]*text-overflow:\s*ellipsis;/);

    expect(tooltipCss).toMatch(/\.ui-tooltip-surface\s*\{[^}]*max-width:\s*clamp\(280px,\s*24rem,\s*560px\);/);
    expect(tooltipCss).toMatch(/\.ui-tooltip-surface\s*\{[^}]*max-height:\s*calc\(100vh\s*-\s*20px\);/);

    expect(skillOrderCss).toMatch(/\.rich-tooltip-skill-key\s*\{[^}]*min-width:\s*[0-9.]+em;[^}]*height:\s*[0-9.]+em;/);
  });

  it("allows header wrapping in LaneMatchupsCard.css, removes dead 560px breakpoint, and uses responsive auto-fit build pills", () => {
    const matchupsCss = readFileSync("src/components/ui/LaneMatchupsCard.css", "utf8") as string;
    const itemBlocksCss = readFileSync("src/components/ui/ItemBlocks.css", "utf8") as string;

    expect(matchupsCss).toMatch(/\.lane-matchups-header\s*\{[^}]*flex-wrap:\s*wrap;/);
    expect(matchupsCss).toMatch(/\.lane-matchups-header-actions\s*\{[^}]*flex-wrap:\s*wrap;/);
    expect(matchupsCss).not.toMatch(/\.lane-matchups-hint\s*\{[^}]*white-space:\s*nowrap;/);
    expect(matchupsCss).not.toContain("@media (max-width: 560px)");
    expect(matchupsCss).toMatch(
      /\.lane-matchups-columns\s*\{[^}]*grid-template-columns:\s*repeat\(auto-fit,/
    );

    expect(itemBlocksCss).toMatch(
      /\.unified-build-pills\s*\{[^}]*grid-template-columns:\s*repeat\(auto-fit,/
    );
  });

  it("replaces dead <840px breakpoints in RuneTree and ProfileMasteriesModal, wraps rune pills, and scales scoreboard badge and masteries modal", () => {
    const runeTreeCss = readFileSync("src/components/ui/RuneTree.css", "utf8") as string;
    const runePagesCss = readFileSync("src/components/ui/RunePagesSelector.css", "utf8") as string;
    const scoreboardCellsCss = readFileSync(
      "src/features/profile/MatchScoreboardCells.css",
      "utf8"
    ) as string;
    const masteriesModalCss = readFileSync(
      "src/features/profile/ProfileMasteriesModal.css",
      "utf8"
    ) as string;

    expect(runeTreeCss).not.toContain("@media (max-width: 600px)");
    expect(runeTreeCss).toMatch(/\.card\.runes-tree-card\s*\{[^}]*container-type:\s*inline-size;/);
    expect(runeTreeCss).toContain("@container runes-tree (max-width: 490px)");
    expect(runePagesCss).toMatch(/\.rune-pages-options\s*\{[^}]*flex-wrap:\s*wrap;/);
    expect(runePagesCss).toMatch(/\.rune-page-btn\s*\{[^}]*flex:\s*1\s+1\s+[0-9.]+rem;/);

    expect(scoreboardCellsCss).toMatch(
      /\.sb-level-badge\s*\{[^}]*min-width:\s*[0-9.]+em;[^}]*height:\s*[0-9.]+em;/
    );

    expect(masteriesModalCss).not.toContain("@media (max-width: 640px)");
    expect(masteriesModalCss).toMatch(
      /\.masteries-modal-dialog\s*\{[^}]*max-width:\s*min\([^;]*em[^;]*\);[^}]*height:\s*min\([^;]*em,\s*[0-9.]+vh\);/
    );
    expect(masteriesModalCss).toMatch(/\.masteries-modal-title\s*\{[^}]*font-size:\s*[0-9.]+em;/);
    expect(masteriesModalCss).toMatch(
      /\.masteries-summary-strip\s*\{[^}]*grid-template-columns:\s*repeat\(auto-fit,/
    );
  });

  it("removes sticky backdrop-filter on ranked headers and permanent will-change on modal-dialog", () => {
    const rankedCss = readFileSync("src/features/ranked/RankedTab.css", "utf8") as string;
    const modalCss = readFileSync("src/components/ui/Modal.css", "utf8") as string;

    expect(rankedCss).not.toMatch(/^\.ranked-lane-section-header\s*\{[^}]*backdrop-filter/m);
    expect(modalCss).not.toMatch(/^\.modal-dialog\s*\{[^}]*will-change/m);
  });

  it("defines :focus-visible rings on all interactive controls that suppress default outline", () => {
    const checks: Array<[string, RegExp]> = [
      ["src/styles/navigation-dock.css", /\.dock-btn:focus-visible/],
      ["src/styles/shell-header.css", /\.window-control-btn:focus-visible/],
      ["src/styles/shell-header.css", /\.update-pill-action:focus-visible/],
      ["src/styles/shell-header.css", /\.update-pill-dismiss:focus-visible/],
      ["src/styles/filter-controls.css", /\.segment-btn:focus-visible/],
      ["src/features/ranked/RankedTab.css", /\.ranked-lane-pill:focus-visible/],
      ["src/features/aram/AramTab.css", /\.aram-choice-card:focus-visible/],
      ["src/features/aram/AramMayhem.css", /\.aram-mayhem-champ-row:focus-visible/],
      ["src/styles/TierListPillsStates.css", /\.champ-favorite-btn:focus-visible/],
      ["src/styles/TierListPillsStates.css", /\.favorites-filter-pill:focus-visible/],
      ["src/features/settings/SettingsBlurSlider.css", /\.blur-range-slider:focus-visible/],
    ];
    for (const [filePath, pattern] of checks) {
      const content = readFileSync(filePath, "utf8") as string;
      expect(content, `${filePath} missing ${pattern}`).toMatch(pattern);
    }
  });
});
