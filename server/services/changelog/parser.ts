export type ChangelogCategoryKey = 'features' | 'balance' | 'ui' | 'fixes' | 'server';

export interface ChangelogCategoryMeta {
  key: ChangelogCategoryKey;
  markdownHeading: string;
  telegramHeading: string;
}

export const CHANGELOG_CATEGORIES: readonly ChangelogCategoryMeta[] = [
  { key: 'features', markdownHeading: 'Новое', telegramHeading: '✨ Новое' },
  { key: 'balance', markdownHeading: 'Баланс', telegramHeading: '⚖️ Баланс' },
  { key: 'ui', markdownHeading: 'Интерфейс', telegramHeading: '🎨 Интерфейс' },
  { key: 'fixes', markdownHeading: 'Исправления', telegramHeading: '🐛 Исправления' },
  { key: 'server', markdownHeading: 'Серверная часть', telegramHeading: '⚙️ Серверная часть' },
] as const;

export type ChangelogCategoriesMap = Record<ChangelogCategoryKey, string[]>;

export interface ChangelogSection {
  id: string;
  categories: ChangelogCategoriesMap;
}

export const MAX_BULLETS = 12;
export const MAX_MESSAGE_LENGTH = 3500;
export const FALLBACK_SERVER_LINE = 'Улучшена серверная часть и стабильность';

const CATEGORY_ALIASES: Record<string, ChangelogCategoryKey> = {
  added: 'features',
  balance: 'balance',
  bugfix: 'fixes',
  bugfixes: 'fixes',
  changed: 'server',
  feature: 'features',
  features: 'features',
  fixed: 'fixes',
  fixes: 'fixes',
  other: 'server',
  ui: 'ui',
  ux: 'ui',
  баланс: 'balance',
  'важные изменения': 'features',
  интерфейс: 'ui',
  исправления: 'fixes',
  нововведения: 'features',
  новое: 'features',
  прочее: 'server',
  'серверная часть': 'server',
  техническое: 'server',
};

const SEMVER_PATTERN = /^v?\d+\.\d+(?:\.\d+)?(?:-[0-9A-Za-z.-]+)?$/;
const MAX_SINGLE_BULLET_LENGTH = 500;

export function createEmptyCategories(): ChangelogCategoriesMap {
  return {
    balance: [],
    features: [],
    fixes: [],
    server: [],
    ui: [],
  };
}

export function normalizeCategoryHeading(heading: string): ChangelogCategoryKey {
  const cleaned = heading
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

  return CATEGORY_ALIASES[cleaned] ?? 'features';
}

export function isSemverVersion(versionId: string): boolean {
  return SEMVER_PATTERN.test(versionId.trim());
}

function parseSectionId(rawHeading: string): string | null {
  const trimmed = rawHeading.trim();
  if (!trimmed) {
    return null;
  }

  const bracketMatch = /^\[([^\]]+)\]/.exec(trimmed);
  if (bracketMatch) {
    return bracketMatch[1].trim() || null;
  }

  const [firstPart] = trimmed.split(/\s+-\s+/);
  return firstPart?.trim() || null;
}

function parseBullet(line: string): string | null {
  const match = /^\s*[-*]\s+(.+)$/.exec(line);
  if (!match) {
    return null;
  }
  const text = match[1].trim();
  return text.length > 0 ? text : null;
}

function appendUnique(target: string[], item: string): void {
  if (!target.includes(item)) {
    target.push(item);
  }
}

export function parseFragment(markdown: string): ChangelogCategoriesMap {
  const categories = createEmptyCategories();
  let currentCategory: ChangelogCategoryKey = 'features';

  for (const rawLine of markdown.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) {
      continue;
    }

    if (line.startsWith('### ')) {
      currentCategory = normalizeCategoryHeading(line.slice(4));
      continue;
    }

    const bullet = parseBullet(rawLine);
    if (bullet) {
      appendUnique(categories[currentCategory], bullet);
    }
  }

  return categories;
}

export function parseChangelog(markdown: string): ChangelogSection[] {
  const sections: ChangelogSection[] = [];
  let currentSection: ChangelogSection | null = null;
  let currentCategory: ChangelogCategoryKey = 'features';
  let ignoreCurrentSection = false;

  for (const rawLine of markdown.split(/\r?\n/)) {
    const trimmed = rawLine.trim();

    if (trimmed.startsWith('## ') && !trimmed.startsWith('### ')) {
      const sectionId = parseSectionId(trimmed.slice(3));
      if (!sectionId || sectionId.toLowerCase() === 'unreleased') {
        currentSection = null;
        ignoreCurrentSection = true;
        continue;
      }

      ignoreCurrentSection = false;
      currentCategory = 'features';
      currentSection = {
        categories: createEmptyCategories(),
        id: sectionId,
      };
      sections.push(currentSection);
      continue;
    }

    if (ignoreCurrentSection || !currentSection) {
      continue;
    }

    if (trimmed.startsWith('### ')) {
      currentCategory = normalizeCategoryHeading(trimmed.slice(4));
      continue;
    }

    const bullet = parseBullet(rawLine);
    if (bullet) {
      appendUnique(currentSection.categories[currentCategory], bullet);
    }
  }

  return sections;
}

export function selectUnannouncedSections(
  sections: ChangelogSection[],
  lastAnnouncedVersion: string | null,
  isFirstRun: boolean,
): ChangelogSection[] {
  if (sections.length === 0) {
    return [];
  }

  if (isFirstRun) {
    return [sections[0]];
  }

  if (lastAnnouncedVersion === null) {
    return sections;
  }

  const lastIndex = sections.findIndex((section) => section.id === lastAnnouncedVersion);
  if (lastIndex === -1) {
    return [sections[0]];
  }

  if (lastIndex === 0) {
    return [];
  }

  return sections.slice(0, lastIndex);
}

export function mergeCategories(sections: ChangelogSection[]): ChangelogCategoriesMap {
  const merged = createEmptyCategories();

  for (const section of sections) {
    for (const { key } of CHANGELOG_CATEGORIES) {
      for (const bullet of section.categories[key]) {
        appendUnique(merged[key], bullet);
      }
    }
  }

  return merged;
}

export function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function formatInlineCodeToHtml(text: string): string {
  const escaped = escapeHtml(text);
  return escaped.replace(/`([^`]+)`/g, '<code>$1</code>');
}

function truncateBullet(text: string): string {
  if (text.length <= MAX_SINGLE_BULLET_LENGTH) {
    return text;
  }
  return `${text.slice(0, MAX_SINGLE_BULLET_LENGTH - 1).trimEnd()}…`;
}

export function countCategoryBullets(categories: ChangelogCategoriesMap): number {
  return CHANGELOG_CATEGORIES.reduce((sum, { key }) => sum + categories[key].length, 0);
}

function hasPlayerFacingChanges(categories: ChangelogCategoriesMap): boolean {
  return (
    categories.features.length > 0 ||
    categories.balance.length > 0 ||
    categories.ui.length > 0 ||
    categories.fixes.length > 0
  );
}

function renderWithLimits(
  header: string,
  blocks: Array<{ heading: string | null; bullets: string[] }>,
): string {
  const totalBullets = blocks.reduce((sum, block) => sum + block.bullets.length, 0);
  const renderedBlocks: string[] = [];
  let includedBullets = 0;
  let currentLength = header.length;

  const getFooterReserve = (remaining: number) =>
    remaining > 0 ? `\n\n…и ещё ${remaining} изменений`.length : 0;

  let limitReached = false;

  for (const block of blocks) {
    if (block.bullets.length === 0) {
      continue;
    }

    const lines: string[] = [];
    const headingLine = block.heading ? `<b>${escapeHtml(block.heading)}</b>` : null;

    for (const rawBullet of block.bullets) {
      if (includedBullets >= MAX_BULLETS) {
        limitReached = true;
        break;
      }

      const formattedBullet = `• ${formatInlineCodeToHtml(truncateBullet(rawBullet))}`;
      const addedPrefixLength =
        lines.length === 0
          ? 2 + (headingLine ? headingLine.length + 1 : 0) + formattedBullet.length
          : 1 + formattedBullet.length;

      const remainingAfter = totalBullets - (includedBullets + 1);
      if (
        currentLength + addedPrefixLength + getFooterReserve(remainingAfter) >
        MAX_MESSAGE_LENGTH
      ) {
        limitReached = true;
        break;
      }

      if (lines.length === 0 && headingLine) {
        lines.push(headingLine);
      }
      lines.push(formattedBullet);
      currentLength += addedPrefixLength;
      includedBullets += 1;
    }

    if (lines.length > 0) {
      renderedBlocks.push(lines.join('\n'));
    }

    if (limitReached) {
      break;
    }
  }

  const omitted = totalBullets - includedBullets;
  const parts = [header, ...renderedBlocks];
  if (omitted > 0) {
    parts.push(`…и ещё ${omitted} изменений`);
  }

  return parts.join('\n\n');
}

export function formatChangelogHtml(sections: ChangelogSection[]): string {
  const merged = mergeCategories(sections);
  const isPlayerUpdate = hasPlayerFacingChanges(merged);

  if (!isPlayerUpdate) {
    const serverBullets = merged.server.length > 0 ? merged.server : [FALLBACK_SERVER_LINE];
    return renderWithLimits('🛠 <b>Обновление сервера</b>', [
      { bullets: serverBullets, heading: null },
    ]);
  }

  const topVersionId = sections[0]?.id ?? '';
  const displayVersion = isSemverVersion(topVersionId)
    ? ` ${escapeHtml(topVersionId.replace(/^v/, ''))}`
    : '';
  const header = `🚀 <b>Вышло обновление${displayVersion}</b>`;

  const blocks = CHANGELOG_CATEGORIES.filter(({ key }) => merged[key].length > 0).map(
    ({ key, telegramHeading }) => ({
      bullets: merged[key],
      heading: telegramHeading,
    }),
  );

  return renderWithLimits(header, blocks);
}
