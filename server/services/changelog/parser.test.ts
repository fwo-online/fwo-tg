import { describe, expect, it } from 'bun:test';
import {
  FALLBACK_SERVER_LINE,
  formatChangelogHtml,
  MAX_BULLETS,
  parseChangelog,
  selectUnannouncedSections,
} from '@/services/changelog/parser';

describe('changelog parser', () => {
  it('parses bracketed sections and ignores [Unreleased]', () => {
    const markdown = `# Changelog

## [Unreleased]

### Новое
- Черновик, который не должен попасть в анонс

## [2026-12-19 (a1b2c3d)]

### Новое
- Добавлен справочник \`/help\`

## [0.8.1] - 2026-12-13

### Баланс
- Скорректирован урон огненного шара
`;

    const sections = parseChangelog(markdown);

    expect(sections.map((section) => section.id)).toEqual(['2026-12-19 (a1b2c3d)', '0.8.1']);
    expect(sections[0].body).toContain('Добавлен справочник `/help`');
    expect(sections[1].body).toContain('Скорректирован урон огненного шара');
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

    expect(selectUnannouncedSections(sections, null, true).map((s) => s.id)).toEqual(['0.8.2']);
  });

  it('groups all unannounced sections above lastAnnouncedVersion and falls back safely if missing', () => {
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

    expect(selectUnannouncedSections(sections, '0.8.1', false).map((s) => s.id)).toEqual([
      '0.8.3',
      '0.8.2',
    ]);
    expect(selectUnannouncedSections(sections, '0.7.0', false).map((s) => s.id)).toEqual(['0.8.3']);
    expect(selectUnannouncedSections(sections, '0.8.3', false)).toEqual([]);
  });
});

describe('formatChangelogHtml', () => {
  it('shows semver in header and hides auto-generated date/SHA section ids', () => {
    const semverHtml = formatChangelogHtml(
      parseChangelog(`# Changelog

## [v0.8.1] - 2026-12-13
### Новое
- Справочник \`/help\`
`),
    );
    expect(semverHtml).toContain('🚀 <b>Вышло обновление 0.8.1</b>');
    expect(semverHtml).toContain('<b>✨ Новое</b>');
    expect(semverHtml).toContain('• Справочник <code>/help</code>');

    const dateShaHtml = formatChangelogHtml(
      parseChangelog(`# Changelog

## [2026-12-19 (a1b2c3d)]
### Новое
- Справочник \`/help\`
`),
    );
    expect(dateShaHtml.startsWith('🚀 <b>Вышло обновление</b>')).toBe(true);
    expect(dateShaHtml).not.toContain('a1b2c3d');
  });

  it('formats fallback message when there are no new sections or only server changes', () => {
    expect(formatChangelogHtml([])).toBe(
      `🛠 <b>Обновление сервера</b>\n\n• ${FALLBACK_SERVER_LINE}`,
    );

    const serverOnlyHtml = formatChangelogHtml(
      parseChangelog(`# Changelog

## [2026-12-19 (a1b2c3d)]
### Серверная часть
- Оптимизирован Docker-образ
`),
    );
    expect(serverOnlyHtml).toBe('🛠 <b>Обновление сервера</b>\n\n• Оптимизирован Docker-образ');
  });

  it('escapes HTML entities via Bun.escapeHTML and preserves markdown punctuation safely', () => {
    const html = formatChangelogHtml(
      parseChangelog(`# Changelog

## [0.8.2] - 2026-12-19
### Исправления
- Проверка \`max_hp < 0 && min_hp > 0\` для [warrior] *crit* (v2)
`),
    );
    expect(html).toContain(
      '• Проверка <code>max_hp &lt; 0 &amp;&amp; min_hp &gt; 0</code> для [warrior] *crit* (v2)',
    );
  });

  it('truncates output at MAX_BULLETS and caps long bullets safely under Telegram limit', () => {
    const bullets = Array.from(
      { length: MAX_BULLETS + 4 },
      (_, i) => `- Пункт ${i + 1}: ${'А'.repeat(300)}`,
    ).join('\n');

    const html = formatChangelogHtml(
      parseChangelog(`# Changelog

## [0.8.2] - 2026-12-19
### Новое
${bullets}
`),
    );

    expect(html).toContain(`• Пункт ${MAX_BULLETS}:`);
    expect(html).not.toContain(`• Пункт ${MAX_BULLETS + 1}:`);
    expect(html).toContain('…и ещё 4 изменений');
    expect(html.length).toBeLessThan(3500);
  });
});
