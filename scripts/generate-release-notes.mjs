import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { isMainEntrypoint, parseValueFlag, resolveRepoRoot } from "./cli-utils.mjs";
import {
  condenseBullet,
  extractChangelogSection,
  localizeKeepAChangelogHeadings,
  normalizeTag,
  normalizeVersion,
  parseSectionIntroAndBullets,
  splitBilingualSections,
  stripInlineMarkdown,
} from "./changelog-parser.mjs";

export {
  extractChangelogSection,
  localizeKeepAChangelogHeadings,
  normalizeTag,
  normalizeVersion,
  splitBilingualSections,
};

const DEFAULT_CHANGELOG_PATH = path.resolve(
  resolveRepoRoot(import.meta.url),
  "CHANGELOG.md"
);
const DEFAULT_GITHUB_REPO = "schumaz/schumaz.gg";

function truncateAtWordBoundary(text, maxLength) {
  if (text.length <= maxLength) {
    return text;
  }
  const slice = text.slice(0, Math.max(0, maxLength - 3));
  const lastSpace = slice.lastIndexOf(" ");
  const cut = lastSpace > maxLength * 0.5 ? slice.slice(0, lastSpace) : slice;
  return `${cut.replace(/[;,:\s]+$/, "")}...`;
}

function resolveChangelogContent(changelogContent, changelogPath) {
  return typeof changelogContent === "string"
    ? changelogContent
    : readFileSync(changelogPath, "utf8");
}

function buildDownloadUrl(tag, fileName, repoSlug = DEFAULT_GITHUB_REPO) {
  const cleanRepo = repoSlug.replace(/^\/+|\/+$/g, "");
  return `https://github.com/${cleanRepo}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(fileName)}`;
}

export function extractReleaseHighlight(markdownSection) {
  const { introLines, bullets } = parseSectionIntroAndBullets(markdownSection);
  if (introLines.length > 0) {
    return introLines.join(" ").trim();
  }
  if (bullets.length > 0) {
    return bullets.slice(0, 4).map(condenseBullet).join(" · ");
  }
  return stripInlineMarkdown(markdownSection);
}

export function buildUpdaterSummary({
  tag,
  changelogContent,
  changelogPath = DEFAULT_CHANGELOG_PATH,
  maxLength = 380,
}) {
  const resolvedContent = resolveChangelogContent(changelogContent, changelogPath);
  const section = extractChangelogSection(resolvedContent, tag);
  const { enRaw } = splitBilingualSections(section.body);
  const { introLines, bullets } = parseSectionIntroAndBullets(enRaw);

  const intro = introLines.map(stripInlineMarkdown).join(" ").trim();
  const fullBullets = bullets.map((item) =>
    stripInlineMarkdown(item).replace(/[.;:]+$/, "")
  );

  const prefix = `Release ${section.tag} — `;
  const fullBulletJoined = fullBullets.length > 0 ? `${fullBullets.join("; ")}.` : "";

  let details = "";
  if (intro && fullBullets.length === 0) {
    details = intro;
  } else if (!intro && fullBulletJoined) {
    details =
      prefix.length + fullBulletJoined.length <= maxLength
        ? fullBulletJoined
        : `${bullets.map(condenseBullet).join("; ")}.`;
  } else if (intro && fullBulletJoined) {
    const introWithDot = /[.!?]$/.test(intro) ? intro : `${intro}.`;
    const candidateFull = `${introWithDot} ${fullBulletJoined}`;
    details =
      prefix.length + candidateFull.length <= maxLength
        ? candidateFull
        : `${introWithDot} ${bullets.map(condenseBullet).join("; ")}.`;
  } else {
    details = stripInlineMarkdown(enRaw);
  }

  return truncateAtWordBoundary(`${prefix}${details}`, maxLength);
}

export function buildBilingualReleaseNotes({
  tag,
  setupName,
  portableName,
  changelogContent,
  changelogPath = DEFAULT_CHANGELOG_PATH,
  repoSlug = process.env.GITHUB_REPOSITORY || DEFAULT_GITHUB_REPO,
}) {
  const resolvedContent = resolveChangelogContent(changelogContent, changelogPath);
  const section = extractChangelogSection(resolvedContent, tag);
  const { enRaw, ptRaw, en, pt } = splitBilingualSections(section.body);

  const setupUrl = buildDownloadUrl(section.tag, setupName, repoSlug);
  const portableUrl = buildDownloadUrl(section.tag, portableName, repoSlug);
  const sumsUrl = buildDownloadUrl(section.tag, "SHA256SUMS.txt", repoSlug);

  const enHighlight = extractReleaseHighlight(enRaw);
  const ptHighlight = ptRaw ? extractReleaseHighlight(ptRaw) : null;
  const highlightsBlock = ptHighlight
    ? `- **EN:** ${enHighlight}\n- **PT-BR:** ${ptHighlight}`
    : `- ${enHighlight}`;

  return `### Download · \`${section.tag}\`

| Build | File / Arquivo | Notes / Detalhes |
| :--- | :--- | :--- |
| **Installer *(Recommended)*** | [\`${setupName}\`](${setupUrl}) | Per-user install (no admin), Start Menu shortcut & automatic background updates · *Instalação por usuário (sem admin), atalho no Menu Iniciar e atualizações automáticas.* |
| **Portable** | [\`${portableName}\`](${portableUrl}) | Single standalone \`.exe\`, no install (notifies for manual updates) · *Executável único sem instalação (avisa para atualização manual).* |

<!-- UNSIGNED NOTICE -->
> [!IMPORTANT]
> **Windows SmartScreen:** Executables are not Authenticode-signed yet — if Windows shows *"Windows protected your PC"*, click **More info → Run anyway** (*Mais informações → Executar assim mesmo*). Verify SHA-256 against [\`SHA256SUMS.txt\`](${sumsUrl}).
<!-- END UNSIGNED NOTICE -->

### Highlights / Destaques

${highlightsBlock}

<details>
<summary><strong>Full Changelog — English (${section.tag})</strong></summary>

${en}

</details>

<details>
<summary><strong>Changelog Completo — Português (BR) (${section.tag})</strong></summary>

${pt}

</details>

<details>
<summary><strong>Verify SHA-256 Integrity / Conferir Integridade (PowerShell)</strong></summary>

\`\`\`powershell
Get-FileHash "${setupName}" -Algorithm SHA256
Get-FileHash "${portableName}" -Algorithm SHA256
\`\`\`

</details>
`;
}

const CLI_VALUE_FLAGS = {
  "--tag": "tag",
  "--setup": "setupName",
  "--portable": "portableName",
  "--out": "outFile",
  "--updater-out": "updaterOutFile",
  "--changelog": "changelogPath",
};

export function parseArgs(argv) {
  const options = {
    tag: null,
    setupName: null,
    portableName: null,
    outFile: null,
    updaterOutFile: null,
    changelogPath: DEFAULT_CHANGELOG_PATH,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const parsed = parseValueFlag(argv, i, CLI_VALUE_FLAGS);
    if (parsed) {
      options[parsed.key] = parsed.value;
      i = parsed.nextIndex;
      continue;
    }
    throw new Error(`Unknown option: ${argv[i]}`);
  }

  if (!options.tag || (!options.outFile && !options.updaterOutFile)) {
    throw new Error(
      "Usage: node scripts/generate-release-notes.mjs --tag <tag> [--setup <file> --portable <file> --out <path>] [--updater-out <path>] [--changelog <path>]"
    );
  }

  if (options.outFile && (!options.setupName || !options.portableName)) {
    throw new Error("--setup and --portable are required when --out is specified.");
  }

  return options;
}

if (isMainEntrypoint(import.meta.url)) {
  const { tag, setupName, portableName, outFile, updaterOutFile, changelogPath } =
    parseArgs(process.argv.slice(2));

  if (outFile) {
    const content = buildBilingualReleaseNotes({
      tag,
      setupName,
      portableName,
      changelogPath,
    });
    writeFileSync(outFile, content, "utf8");
  }

  if (updaterOutFile) {
    const summary = buildUpdaterSummary({ tag, changelogPath });
    writeFileSync(updaterOutFile, `${summary}\n`, "utf8");
  }
}
