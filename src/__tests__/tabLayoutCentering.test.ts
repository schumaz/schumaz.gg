import { describe, expect, it } from "vitest";
import shellHeaderCss from "../styles/shell-header.css?raw";
import tokensShellCss from "../styles/tokens-shell.css?raw";
import navigationDockCss from "../styles/navigation-dock.css?raw";
import shellViewportPowerCss from "../styles/shell-viewport-power.css?raw";
import tierListSharedCss from "../styles/TierListShared.css?raw";
import rankedTabCss from "../features/ranked/RankedTab.css?raw";
import arenaTabCss from "../features/arena/ArenaTab.css?raw";
import aramMayhemCss from "../features/aram/AramMayhem.css?raw";
import aramMayhemResponsiveCss from "../features/aram/AramMayhemResponsive.css?raw";
import settingsTabCss from "../features/settings/SettingsTab.css?raw";
import profileTabCss from "../features/profile/ProfileTab.css?raw";
import profileMatchesCss from "../features/profile/ProfileMatches.css?raw";
import profileHeroCardCss from "../features/profile/ProfileHeroCard.css?raw";
import profileResponsiveCss from "../features/profile/ProfileResponsive.css?raw";
import matchScoreboardCss from "../features/profile/MatchScoreboard.css?raw";
import champSelectCss from "../features/champ-select/ChampSelect.css?raw";
import arenaPanelCss from "../components/ui/ArenaPanel.css?raw";
import itemBlocksCss from "../components/ui/ItemBlocks.css?raw";
import buildPanelsResponsiveCss from "../components/ui/BuildPanelsResponsive.css?raw";
import modalCss from "../components/ui/Modal.css?raw";
import startupLoadingCss from "../components/ui/StartupLoadingScreen.css?raw";
import onboardingModalCss from "../features/settings/OnboardingModal.css?raw";
import profileOverviewCss from "../features/profile/ProfileOverview.css?raw";
import matchLoadoutSlotsCss from "../features/profile/MatchLoadoutSlots.css?raw";

function extractRuleBlock(css: string, selectorPattern: RegExp): string {
  const match = css.match(selectorPattern);
  expect(match, `Expected CSS rule matching ${selectorPattern}`).not.toBeNull();
  return match![0];
}

describe("Tab layout centering, grid track sizing, and block-only intrinsic sizing", () => {
  it("keeps .header padding symmetric and places the 16px brand inset on .header-brand", () => {
    const headerRule = extractRuleBlock(shellHeaderCss, /\.header\s*\{[^}]*\}/);
    expect(headerRule).toMatch(/padding:\s*0\s*;/);

    const brandRule = extractRuleBlock(shellHeaderCss, /\.header-brand\s*\{[^}]*\}/);
    expect(brandRule).toMatch(/padding:\s*6px 8px 6px 16px\s*;/);
  });

  it("centers Settings groups inside a full-width container with symmetric scrollbar gutters", () => {
    const containerRule = extractRuleBlock(settingsTabCss, /\.settings-container\s*\{[^}]*\}/);
    expect(containerRule).toMatch(/width:\s*100%\s*;/);
    expect(containerRule).toMatch(/align-items:\s*center\s*;/);
    expect(containerRule).toMatch(/scrollbar-gutter:\s*stable both-edges\s*;/);

    const groupRule = extractRuleBlock(settingsTabCss, /\.settings-section-group\s*\{[^}]*\}/);
    expect(groupRule).toMatch(/width:\s*100%\s*;/);
    expect(groupRule).toMatch(/max-width:\s*804px\s*;/);
  });

  it("uses minmax(0, ...) with >=1fr tracks and min-width: 0 on split grids and columns", () => {
    const aramGridRule = extractRuleBlock(
      aramMayhemCss,
      /\/\* ARAM Mayhem Split Layout \*\/\s*\.aram-mayhem-grid\s*\{[^}]*\}/
    );
    expect(aramGridRule).toMatch(
      /grid-template-columns:\s*minmax\(0,\s*85fr\)\s+minmax\(0,\s*135fr\)\s*;/
    );
    const aramColRule = extractRuleBlock(aramMayhemCss, /\.aram-mayhem-col\s*\{[^}]*\}/);
    expect(aramColRule).toMatch(/min-width:\s*0\s*;/);

    const profileGridRule = extractRuleBlock(
      profileTabCss,
      /\/\* Profile 2-Column Split Grid \*\/\s*\.profile-split-grid\s*\{[^}]*\}/
    );
    expect(profileGridRule).toMatch(
      /grid-template-columns:\s*minmax\(0,\s*92fr\)\s+minmax\(0,\s*138fr\)\s*;/
    );
    const profileColRule = extractRuleBlock(profileTabCss, /\.profile-col\s*\{[^}]*\}/);
    expect(profileColRule).toMatch(/min-width:\s*0\s*;/);

    const dashboardGridRule = extractRuleBlock(
      champSelectCss,
      /\.dashboard-split-grid\s*\{[^}]*\}/
    );
    expect(dashboardGridRule).toMatch(
      /grid-template-columns:\s*minmax\(0,\s*1fr\)\s+minmax\(0,\s*1\.04fr\)\s*;/
    );
    const dashboardColRule = extractRuleBlock(champSelectCss, /\.dashboard-col\s*\{[^}]*\}/);
    expect(dashboardColRule).toMatch(/min-width:\s*0\s*;/);

    const arenaBlocksRule = extractRuleBlock(
      arenaPanelCss,
      /\.grid-blocks\.grid-blocks-arena\s*\{[^}]*\}/
    );
    expect(arenaBlocksRule).toMatch(
      /grid-template-columns:\s*minmax\(0,\s*1\.55fr\)\s+minmax\(0,\s*1fr\)\s*;/
    );

    const itemBlocksRule = extractRuleBlock(itemBlocksCss, /\.grid-blocks\s*\{[^}]*\}/);
    expect(itemBlocksRule).toMatch(
      /grid-template-columns:\s*minmax\(0,\s*1fr\)\s+minmax\(0,\s*1\.38fr\)\s*;/
    );

    // Ensure no grid-template-columns or grid-template-rows uses sub-1fr tracks (0.xfr)
    for (const css of [
      aramMayhemCss,
      tierListSharedCss,
      profileTabCss,
      profileMatchesCss,
      matchScoreboardCss,
      champSelectCss,
      arenaPanelCss,
      itemBlocksCss,
    ]) {
      expect(css).not.toMatch(/grid-template-(?:columns|rows):[^;]*\b0\.\d+fr\b/);
    }
  });

  it("uses contain-intrinsic-block-size instead of two-axis contain-intrinsic-size across tabs and rows", () => {
    const stylesheets = [
      { name: "shell-viewport-power.css", css: shellViewportPowerCss },
      { name: "TierListShared.css", css: tierListSharedCss },
      { name: "AramMayhem.css", css: aramMayhemCss },
      { name: "ProfileMatches.css", css: profileMatchesCss },
      { name: "ArenaPanel.css", css: arenaPanelCss },
      { name: "MatchScoreboard.css", css: matchScoreboardCss },
    ];

    for (const { name, css } of stylesheets) {
      expect(css, `${name} must not lock horizontal intrinsic size`).not.toMatch(
        /contain-intrinsic-size\s*:/
      );
      expect(css, `${name} must declare contain-intrinsic-block-size`).toMatch(
        /contain-intrinsic-block-size\s*:/
      );
    }
  });

  it("adapts MatchScoreboard via @container queries and wraps ProfileHeroCard by 920px", () => {
    const drawerRule = extractRuleBlock(matchScoreboardCss, /\.match-scoreboard-drawer\s*\{[^}]*\}/);
    expect(drawerRule).toMatch(/container-type:\s*inline-size\s*;/);
    expect(matchScoreboardCss).toContain("@container scoreboard (max-width: 650px)");
    expect(matchScoreboardCss).toContain("@container scoreboard (max-width: 550px)");
    expect(matchScoreboardCss).not.toContain("@media (max-width: 1080px)");
    expect(matchScoreboardCss).not.toContain("@media (max-width: 860px)");

    expect(profileHeroCardCss).toContain("@media (max-width: 920px)");
    expect(profileHeroCardCss).not.toContain("@media (max-width: 1080px)");
    expect(profileHeroCardCss).not.toContain("@media (max-width: 860px)");
  });

  it("compacts tierlist toolbars and spacing under @media (max-height: 680px) without hiding filters", () => {
    expect(tierListSharedCss).toContain("@media (max-height: 680px)");
    expect(tierListSharedCss).toMatch(
      /@media\s*\(max-height:\s*680px\)[\s\S]*\.tierlist-toolbar-card\s+\.tierlist-hero-right\s*\{[^}]*flex-direction:\s*row;/
    );
    expect(tierListSharedCss).toMatch(
      /@media\s*\(max-height:\s*680px\)[\s\S]*\.tierlist-toolbar-card\s+\.champ-filters-bar\s*\{[^}]*padding-top:\s*5px;/
    );
    expect(tierListSharedCss).not.toMatch(
      /@media\s*\(max-height:\s*680px\)[\s\S]*display:\s*none/
    );

    expect(rankedTabCss).toContain("@media (max-height: 680px)");
    expect(rankedTabCss).toMatch(
      /@media\s*\(max-height:\s*680px\)[\s\S]*\.ranked-lane-tabs-row\s*\{[^}]*padding-top:\s*5px;/
    );

    expect(arenaTabCss).toContain("@media (max-height: 680px)");
    expect(arenaTabCss).toMatch(
      /@media\s*\(max-height:\s*680px\)[\s\S]*--tierlist-scroll-gap:\s*8px;/
    );
  });

  it("guards modals, onboarding, startup, and roles popover with viewport max-height + scroll and scopes match-items-wrap", () => {
    for (const [css, selector] of [
      [modalCss, /\.modal-dialog\s*\{[^}]*\}/],
      [onboardingModalCss, /\.language-onboarding-card\s*\{[^}]*\}/],
      [startupLoadingCss, /\.startup-card\s*\{[^}]*\}/],
      [profileOverviewCss, /\.overview-roles-popover\s*\{[^}]*\}/],
    ] as const) {
      const rule = extractRuleBlock(css, selector);
      expect(rule).toMatch(/max-height:\s*calc\(100vh\s*-\s*24px\)\s*;/);
      expect(rule).toMatch(/overflow-y:\s*auto\s*;/);
    }

    expect(matchLoadoutSlotsCss).toMatch(/\.match-row\s+\.match-items-wrap\s*\{/);
    expect(matchLoadoutSlotsCss).not.toMatch(/@media\s*\(max-width:\s*860px\)\s*\{\s*\.match-items-wrap\s*\{/);
  });

  it("enforces FEAT-03 compact shell, responsive stylesheets hygiene, and locked profile summoner name invariant", () => {
    expect(tokensShellCss).toContain("--shell-pad-x: 16px;");
    expect(tokensShellCss).toContain("@media (max-height: 680px), (max-width: 1180px)");
    expect(tokensShellCss).toContain("@media (max-height: 580px), (max-width: 920px)");
    expect(shellHeaderCss).toContain("var(--shell-pad-x");
    expect(shellHeaderCss).toMatch(/grid-template-columns:\s*auto\s+minmax\(0,\s*1fr\)\s+auto;/);
    expect(navigationDockCss).toMatch(/\.floating-dock\s*\{[^}]*max-width:\s*100%;/);
    expect(navigationDockCss).toContain("@media (max-width: 840px)");

    expect(tierListSharedCss).toContain("@media (max-height: 580px)");
    expect(tierListSharedCss).not.toMatch(/@media\s*\(max-height:\s*580px\)[\s\S]*display:\s*none/);

    // Locked AGENTS.md invariant: ProfileResponsive.css rules must never alter .profile-summoner-name
    expect(profileResponsiveCss.replace(/\/\*[\s\S]*?\*\//g, "")).not.toContain("profile-summoner-name");
    expect(profileHeroCardCss).toContain(
      "font-size: clamp(32.2px, min(4.6vw, calc(61.6px + var(--ui-grow) * 0.9)), 72px);"
    );
    expect(profileResponsiveCss).toContain("@media (max-width: 1080px), (max-height: 660px)");
    expect(profileResponsiveCss).toContain("@media (max-width: 820px)");

    for (const css of [aramMayhemResponsiveCss, buildPanelsResponsiveCss, profileResponsiveCss]) {
      expect(css).not.toMatch(/grid-template-(?:columns|rows):[^;]*\b0\.\d+fr\b/);
      expect(css).not.toMatch(/contain-intrinsic-size\s*:/);
      expect(css).not.toMatch(/transition:\s*all\b/);
    }
  });
});
