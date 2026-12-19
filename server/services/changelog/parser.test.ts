import { describe, expect, it } from 'bun:test';
import {
  FALLBACK_SERVER_LINE,
  formatChangelogHtml,
  MAX_BULLETS,
  MAX_MESSAGE_LENGTH,
  parseChangelog,
  selectUnannouncedSections,
} from '@/services/changelog/parser';

describe('changelog parser', () => {
  it('parses named sections in multiple header formats and ignores [Unreleased]', () => {
    const markdown = `# Changelog

## [Unreleased]

### Новое
- Черновик, который не должен попасть в анонс

## [2026-12-19 (a1b2c3d)]

### Новое
- Добавлен справочник \`/help\`

### Исправления
* Исправлен дебафф блокировки лечения

## [0.8.1] - 2026-12-13

### Баланс
- Скорректирован урон огненного шара

## 0.8.0 - 2026-12-10
- Пункт без подзаголовка категории
`;

    const sections = parseChangelog(markdown);

    expect(sections.map((section) => section.id)).toEqual([
      '2026-12-19 (a1b2c3d)',
      '0.8.1',
      '0.8.0',
    ]);
    expect(sections[0].categories.features).toEqual(['Добавлен справочник `/help`']);
    expect(sections[0].categories.fixes).toEqual(['Исправлен дебафф блокировки лечения']);
    expect(sections[1].categories.balance).toEqual(['Скорректирован урон огненного шара']);
    expect(sections[2].categories.features).toEqual(['Пункт без подзаголовка категории']);
  });

  it('selects only the top section on first run to avoid spamming history', () => {
    const sections = parseChangelog(`# Changelog

## [0.8.2] - 2026-12-15
### Новое
- Новая фича

## [0.8.1] - 2026-12-13
### Новое
- Старая фича
`);

    const selected = selectUnannouncedSections(sections, null, true);
    expect(selected.map((section) => section.id)).toEqual(['0.8.2']);
  });

  it('groups all unannounced sections above lastAnnouncedVersion', () => {
    const sections = parseChangelog(`# Changelog

## [0.8.3] - 2026-12-19
### Новое
- Фича 3

## [0.8.2] - 2026-12-16
### Исправления
- Фикс 2

## [0.8.1] - 2026-12-13
### Новое
- Уже анонсированная фича
`);

    const selected = selectUnannouncedSections(sections, '0.8.1', false);
    expect(selected.map((section) => section.id)).toEqual(['0.8.3', '0.8.2']);
  });

  it('falls back to only the top section when lastAnnouncedVersion is no longer in the file', () => {
    const sections = parseChangelog(`# Changelog

## [0.9.0] - 2026-12-19
### Новое
- Новое обновление

## [0.8.9] - 2026-12-18
### Новое
- Прошлое обновление
`);

    const selected = selectUnannouncedSections(sections, '0.7.0', false);
    expect(selected.map((section) => section.id)).toEqual(['0.9.0']);
  });

  it('returns empty list when already on the latest section', () => {
    const sections = parseChangelog(`# Changelog

## [0.9.0] - 2026-12-19
### Новое
- Новое обновление
`);

    expect(selectUnannouncedSections(sections, '0.9.0', false)).toEqual([]);
  });
});

describe('formatChangelogHtml', () => {
  it('shows semver in header and hides auto-generated date/SHA section ids', () => {
    const semverSections = parseChangelog(`# Changelog

## [v0.8.1] - 2026-12-13
### Новое
- Справочник \`/help\`
`);
    const semverHtml = formatChangelogHtml(semverSections);
    expect(semverHtml).toContain('🚀 <b>Вышло обновление 0.8.1</b>');
    expect(semverHtml).toContain('<b>✨ Новое</b>');
    expect(semverHtml).toContain('• Справочник <code>/help</code>');

    const dateShaSections = parseChangelog(`# Changelog

## [2026-12-19 (a1b2c3d)]
### Новое
- Справочник \`/help\`
`);
    const dateShaHtml = formatChangelogHtml(dateShaSections);
    expect(dateShaHtml.startsWith('🚀 <b>Вышло обновление</b>')).toBe(true);
    expect(dateShaHtml).not.toContain('a1b2c3d');
  });

  it('formats fallback message when there are no new sections or only server changes', () => {
    const emptyHtml = formatChangelogHtml([]);
    expect(emptyHtml).toBe(`🛠 <b>Обновление сервера</b>\n\n• ${FALLBACK_SERVER_LINE}`);

    const serverOnlySections = parseChangelog(`# Changelog

## [2026-12-19 (a1b2c3d)]
### Серверная часть
- Оптимизирован Docker-образ
`);
    expect(formatChangelogHtml(serverOnlySections)).toBe(
      '🛠 <b>Обновление сервера</b>\n\n• Оптимизирован Docker-образ',
    );
  });

  it('escapes HTML entities and preserves markdown punctuation safely', () => {
    const sections = parseChangelog(`# Changelog

## [0.8.2] - 2026-12-19
### Исправления
- Проверка \`max_hp < 0 && min_hp > 0\` для [warrior] *crit* (v2)
`);

    const html = formatChangelogHtml(sections);
    expect(html).toContain(
      '• Проверка <code>max_hp &lt; 0 &amp;&amp; min_hp &gt; 0</code> для [warrior] *crit* (v2)',
    );
  });

  it('truncates output at MAX_BULLETS and appends omitted count', () => {
    const bullets = Array.from({ length: MAX_BULLETS + 4 }, (_, i) => `- Пункт ${i + 1}`).join(
      '\n',
    );
    const sections = parseChangelog(`# Changelog

## [0.8.2] - 2026-12-19
### Новое
${bullets}
`);

    const html = formatChangelogHtml(sections);
    expect(html).toContain(`• Пункт ${MAX_BULLETS}`);
    expect(html).not.toContain(`• Пункт ${MAX_BULLETS + 1}`);
    expect(html).toContain('…и ещё 4 изменений');
  });

  it('respects MAX_MESSAGE_LENGTH when bullets are very long', () => {
    const longText = 'А'.repeat(450);
    const bullets = Array.from({ length: 12 }, (_, i) => `- ${i + 1}: ${longText}`).join('\n');
    const sections = parseChangelog(`# Changelog

## [0.8.2] - 2026-12-19
### Новое
${bullets}
`);

    const html = formatChangelogHtml(sections);
    expect(html.length).toBeLessThanOrEqual(MAX_MESSAGE_LENGTH);
    expect(html).toContain('…и ещё');
  });
});
