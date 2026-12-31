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

function resolveCssImport(fromFile: string, specifier: string): string {
  const parts = fromFile.split("/").slice(0, -1);
  for (const seg of specifier.split("/")) {
    if (seg === "..") parts.pop();
    else if (seg !== ".") parts.push(seg);
  }
  return parts.join("/");
}

describe("MED-01 Modular CSS Architecture & Tokenization", () => {
  it("keeps shell CSS in src/App.css and limits direct CSS imports to lazy tab, modal, sub-view, and UI entrypoints", () => {
    const allowed = [
      "src/App.tsx",
      "src/components/ui/ArenaAugmentsCard.tsx", "src/components/ui/ArenaSynergiesCard.tsx",
      "src/components/ui/ChampHeroTop.tsx", "src/components/ui/FilterDropdown.tsx",
      "src/components/ui/InjectionStatusPills.tsx", "src/components/ui/ItemBlocks.tsx",
      "src/components/ui/LaneMatchupsCard.tsx", "src/components/ui/LobbySlotsBar.tsx",
      "src/components/ui/PatchProtectionIndicator.tsx", "src/components/ui/RuneMayhemNotice.tsx",
      "src/components/ui/RunePagesSelector.tsx", "src/components/ui/RuneTree.tsx",
      "src/components/ui/SearchInput.tsx", "src/components/ui/SkillOrderCard.tsx",
      "src/components/ui/SpellsBar.tsx",
      "src/features/aram/AramMayhemView.tsx", "src/features/aram/AramTab.tsx",
      "src/features/arena/ArenaTab.tsx", "src/features/champ-select/ChampSelectTab.tsx",
      "src/features/profile/MatchScoreboardDrawer.tsx", "src/features/profile/ProfileMasteriesView.tsx",
      "src/features/profile/ProfileMatchesCard.tsx", "src/features/ranked/RankedTab.tsx",
      "src/features/settings/ClearCacheModal.tsx", "src/features/settings/FlashOnboardingModal.tsx",
      "src/features/settings/LanguageOnboardingModal.tsx", "src/features/settings/PatchProtectionModal.tsx",
      "src/features/settings/ResetFavoritesModal.tsx", "src/features/settings/SettingsAutomationSection.tsx",
      "src/features/settings/SettingsTab.tsx",
    ];
    const appCss = readFileSync("src/App.css", "utf8") as string;
    const appImported = Array.from(appCss.matchAll(/@import\s+"\.\/([^"]+\.css)";/g), (m) => `src/${m[1]}`);
    const sourceFiles = collectFiles("src", (p) => (p.endsWith(".ts") || p.endsWith(".tsx")) && !p.includes("__tests__") && !p.includes(".test."));
    const importers = sourceFiles.filter((f) => /import\s+["'][^"']+\.css["']/.test(readFileSync(f, "utf8") as string)).sort();
    expect(importers).toEqual(allowed);
    const lazyImported = importers
      .filter((f) => f !== "src/App.tsx")
      .flatMap((f) =>
        Array.from((readFileSync(f, "utf8") as string).matchAll(/import\s+["']([^"']+\.css)["'];/g), (m) => resolveCssImport(f, m[1]))
      );
    const uniqueImported = Array.from(new Set([...appImported, ...lazyImported])).sort();
    expect(uniqueImported).toEqual(collectFiles("src", (p) => p.endsWith(".css") && p !== "src/App.css").sort());
    expect(appImported[appImported.length - 1]).toBe("src/styles/navigation-dock.css");
    for (const tabFile of [
      "src/features/champ-select/ChampSelectTab.tsx", "src/features/ranked/RankedTab.tsx",
      "src/features/arena/ArenaTab.tsx", "src/features/aram/AramTab.tsx",
    ]) {
      expect(readFileSync(tabFile, "utf8") as string, `${tabFile} must import ChampSelect.css for .dashboard-layout`).toContain("ChampSelect.css");
    }
    expect(readFileSync("src/features/profile/ProfileTab.css", "utf8") as string).toContain(".mode-chip");
    const arenaPanelCss = readFileSync("src/components/ui/ArenaPanel.css", "utf8") as string;
    expect(arenaPanelCss).toContain(".block-item.block-kind-prismatic");
    expect(arenaPanelCss).toContain(".block-badge.block-badge-prismatic");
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
    const scoreboardCss = readFileSync("src/features/profile/MatchScoreboard.css", "utf8") as string;

    expect(slotsCss).toContain("--slot-size");
    expect(slotsCss).toContain("var(--slot-size");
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
    const shellViewportPowerCss = readFileSync("src/styles/shell-viewport-power.css", "utf8") as string;
    const cardsCss = readFileSync("src/styles/cards-controls.css", "utf8") as string;
    const dockCss = readFileSync("src/styles/navigation-dock.css", "utf8") as string;
    const tierListCss = readFileSync("src/styles/TierListShared.css", "utf8") as string;
    const matchesCss = readFileSync("src/features/profile/ProfileMatches.css", "utf8") as string;
    const heroCss = readFileSync("src/features/profile/ProfileHeroCard.css", "utf8") as string;
    const aramMayhemCss = readFileSync("src/features/aram/AramMayhem.css", "utf8") as string;

    expect(profileCss).toMatch(/\.profile-view:not\(\.profile-blur-off\)\s+\.card:not\(\.idle-card\)::before\s*\{[^}]*contain:\s*layout paint;[^}]*backdrop-filter:\s*blur\(/);
    expect(profileCss).toMatch(/\.profile-wallpaper-img\s*\{[^}]*filter:\s*blur\(1px\)\s+saturate\(1\.05\);/);
    expect(profileCss).toMatch(/\.gpu-effects-disabled\s+\.profile-wallpaper-img\s*\{[^}]*filter:\s*none\s*!important;/);
    expect(shellViewportPowerCss).toMatch(/\.tab-content\.inactive-tab\s+\.card::before,\s*\.tabs-viewport\[data-transition-dir\]\s+\.tab-content\s+\.card::before\s*\{[^}]*backdrop-filter:\s*none\s*!important;/);
    expect(profileCss).toContain(".profile-view .card:not(.idle-card) .card::before");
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
    expect(matchupsCss).toMatch(/\.lane-matchups-columns\s*\{[^}]*grid-template-columns:\s*repeat\(auto-fit,/);
    expect(itemBlocksCss).toMatch(/\.unified-build-pills\s*\{[^}]*grid-template-columns:\s*repeat\(auto-fit,/);
  });

  it("replaces dead <840px breakpoints in RuneTree, wraps rune pills, and enforces virtualized Mastery catalog grid", () => {
    const runeTreeCss = readFileSync("src/components/ui/RuneTree.css", "utf8") as string;
    const runePagesCss = readFileSync("src/components/ui/RunePagesSelector.css", "utf8") as string;
    const scoreboardCellsCss = readFileSync("src/features/profile/MatchScoreboardCells.css", "utf8") as string;
    const masteriesViewCss = readFileSync("src/features/profile/ProfileMasteriesView.css", "utf8") as string;

    expect(runeTreeCss).not.toContain("@media (max-width: 600px)");
    expect(runeTreeCss).toMatch(/\.card\.runes-tree-card\s*\{[^}]*container-type:\s*inline-size;/);
    expect(runeTreeCss).toContain("@container runes-tree (max-width: 490px)");
    expect(runePagesCss).toMatch(/\.rune-pages-options\s*\{[^}]*flex-wrap:\s*wrap;/);
    expect(runePagesCss).toMatch(/\.rune-page-btn\s*\{[^}]*flex:\s*1\s+1\s+[0-9.]+rem;/);
    expect(scoreboardCellsCss).toMatch(/\.sb-level-badge\s*\{[^}]*min-width:\s*[0-9.]+em;[^}]*height:\s*[0-9.]+em;/);
    expect(masteriesViewCss).toMatch(/\.mastery-catalog-card\s*\{[^}]*content-visibility:\s*auto;/);
    expect(masteriesViewCss).toMatch(/\.mastery-catalog-card\s*\{[^}]*contain-intrinsic-block-size:\s*auto\s+96px;/);
    expect(masteriesViewCss).toMatch(/\.masteries-catalog-grid\s*\{[^}]*grid-template-columns:\s*repeat\(auto-fill,/);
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
      ["src/styles/shared-badges.css", /\.champ-favorite-btn:focus-visible/],
      ["src/styles/TierListPillsStates.css", /\.favorites-filter-pill:focus-visible/],
      ["src/features/settings/SettingsBlurSlider.css", /\.blur-range-slider:focus-visible/],
    ];
    for (const [filePath, pattern] of checks) {
      const content = readFileSync(filePath, "utf8") as string;
      expect(content, `${filePath} missing ${pattern}`).toMatch(pattern);
    }
  });
});
