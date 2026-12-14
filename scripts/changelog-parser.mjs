const KEEP_A_CHANGELOG_PT_MAP = new Map([
  ["added", "Adicionado"],
  ["changed", "Alterado"],
  ["deprecated", "Obsoleto"],
  ["removed", "Removido"],
  ["fixed", "Corrigido"],
  ["security", "Segurança"],
  ["performance", "Desempenho"],
  ["documentation", "Documentação"],
  ["docs", "Documentação"],
  ["internal", "Interno"],
  ["chore", "Manutenção"],
  ["ci/cd", "CI/CD"],
]);

export function normalizeVersion(tagOrVersion) {
  const cleaned = String(tagOrVersion ?? "")
    .trim()
    .replace(/^v/i, "");
  if (!cleaned) {
    throw new Error("Release tag/version cannot be empty.");
  }
  return cleaned;
}

export function normalizeTag(tagOrVersion) {
  return `v${normalizeVersion(tagOrVersion)}`;
}

export function extractChangelogSection(changelogContent, tagOrVersion) {
  const targetVersion = normalizeVersion(tagOrVersion);
  const lines = changelogContent.replace(/\r\n/g, "\n").split("\n");

  const sectionHeaderRegex = /^##\s+\[([^\]]+)\](?:\s+-\s+([^\s]+))?.*$/;
  let startIndex = -1;
  let date = null;

  for (let i = 0; i < lines.length; i += 1) {
    const match = lines[i].match(sectionHeaderRegex);
    if (!match) {
      continue;
    }
    const headingVersion = match[1].trim().replace(/^v/i, "");
    if (headingVersion.toLowerCase() === targetVersion.toLowerCase()) {
      startIndex = i + 1;
      date = match[2]?.trim() || null;
      break;
    }
  }

  if (startIndex === -1) {
    throw new Error(`Could not find section '## [${targetVersion}]' in CHANGELOG.md.`);
  }

  const collected = [];
  for (let i = startIndex; i < lines.length; i += 1) {
    if (/^##\s+/.test(lines[i])) {
      break;
    }
    collected.push(lines[i]);
  }

  const body = collected.join("\n").trim();
  if (!body) {
    throw new Error(`Section '## [${targetVersion}]' in CHANGELOG.md is empty.`);
  }

  return {
    version: targetVersion,
    tag: normalizeTag(targetVersion),
    date,
    body,
  };
}

function shiftHeadingsToH4(markdown) {
  return markdown
    .split("\n")
    .map((line) => (line.startsWith("### ") ? `#${line}` : line))
    .join("\n")
    .trim();
}

export function localizeKeepAChangelogHeadings(markdown) {
  return markdown
    .split("\n")
    .map((line) => {
      const match = line.match(/^(#{3,6})\s+(.+?)\s*$/);
      if (!match) {
        return line;
      }
      const [, hashes, title] = match;
      const localized = KEEP_A_CHANGELOG_PT_MAP.get(title.toLowerCase());
      return localized ? `${hashes} ${localized}` : line;
    })
    .join("\n")
    .trim();
}

export function splitBilingualSections(sectionBody) {
  const lines = sectionBody.replace(/\r\n/g, "\n").split("\n");
  const enHeadingRegex = /^#{3,4}\s+(?:English|EN)\s*$/i;
  const ptHeadingRegex = /^#{3,4}\s+(?:Portugu[êe]s(?:\s*\(BR\))?|PT-BR)\s*$/i;

  const preamble = [];
  const enLines = [];
  const ptLines = [];
  let activeLang = null;

  for (const line of lines) {
    if (enHeadingRegex.test(line)) {
      activeLang = "en";
      continue;
    }
    if (ptHeadingRegex.test(line)) {
      activeLang = "pt";
      continue;
    }
    if (activeLang === "en") {
      enLines.push(line);
    } else if (activeLang === "pt") {
      ptLines.push(line);
    } else {
      preamble.push(line);
    }
  }

  const rawEn = enLines.join("\n").trim();
  const rawPt = ptLines.join("\n").trim();
  const rawPreamble = preamble.join("\n").trim();

  if (!rawEn && !rawPt) {
    const normalized = shiftHeadingsToH4(sectionBody);
    return {
      enRaw: sectionBody.trim(),
      ptRaw: null,
      en: normalized,
      pt: localizeKeepAChangelogHeadings(normalized),
    };
  }

  const withPreamble = (langBody) =>
    [rawPreamble, langBody].filter(Boolean).join("\n\n").trim();

  const effectiveEnRaw = rawEn ? withPreamble(rawEn) : withPreamble(rawPt);
  const effectivePtRaw = rawPt ? withPreamble(rawPt) : null;
  const enNormalized = shiftHeadingsToH4(effectiveEnRaw);
  const ptNormalized = effectivePtRaw
    ? shiftHeadingsToH4(effectivePtRaw)
    : localizeKeepAChangelogHeadings(enNormalized);

  return {
    enRaw: effectiveEnRaw,
    ptRaw: effectivePtRaw,
    en: enNormalized,
    pt: ptNormalized,
  };
}

export function stripInlineMarkdown(text) {
  return text
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

export function condenseBullet(text) {
  const cleaned = stripInlineMarkdown(text).replace(/[.;:]+$/, "");
  const colonMatch = cleaned.match(/^([^:]{3,55}):\s+(.+)$/);
  return colonMatch ? colonMatch[1].trim() : cleaned;
}

export function parseSectionIntroAndBullets(markdownSection) {
  const introLines = [];
  const bullets = [];
  let seenHeadingOrList = false;

  for (const line of markdownSection.replace(/\r\n/g, "\n").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (/^#{1,6}\s+/.test(trimmed) || /^\s+[-*]\s+/.test(line)) {
      seenHeadingOrList = true;
      continue;
    }
    if (/^[-*]\s+/.test(line)) {
      seenHeadingOrList = true;
      bullets.push(line.replace(/^[-*]\s+/, "").trim());
      continue;
    }
    if (!seenHeadingOrList) {
      introLines.push(trimmed);
    }
  }

  return { introLines, bullets };
}
