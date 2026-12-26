import { describe, expect, it } from 'bun:test';
import {
  FALLBACK_SERVER_LINE,
  formatChangelogMarkdown,
  MAX_BULLETS,
  selectUnannouncedFragments,
} from '@/services/changelog/parser';

describe('selectUnannouncedFragments', () => {
  const fragments = [
    { body: '### Новое\n- Старая фича', name: '2026-12-15-old.md' },
    { body: '### Исправления\n- Фикс 2', name: '2026-12-19-fix.md' },
    { body: '### Новое\n- Новая фича', name: '2026-12-24-new.md' },
  ];

  it('returns empty array when there are no fragments', () => {
    expect(selectUnannouncedFragments([], undefined, false)).toEqual([]);
    expect(selectUnannouncedFragments([], [], true)).toEqual([]);
  });

  it('selects only the latest fragment on first run to avoid spamming history', () => {
    expect(selectUnannouncedFragments(fragments, undefined, false).map((f) => f.name)).toEqual([
      '2026-12-24-new.md',
    ]);
  });

  it('returns empty array when upgrading from legacy meta without announcedFiles', () => {
    expect(selectUnannouncedFragments(fragments, undefined, true)).toEqual([]);
  });

  it('returns only fragments whose filenames are not in announcedFiles', () => {
    expect(
      selectUnannouncedFragments(fragments, ['2026-12-15-old.md'], true).map((f) => f.name),
    ).toEqual(['2026-12-19-fix.md', '2026-12-24-new.md']);

    expect(
      selectUnannouncedFragments(
        fragments,
        ['2026-12-15-old.md', '2026-12-19-fix.md', '2026-12-24-new.md'],
        true,
      ),
    ).toEqual([]);
  });
});

describe('formatChangelogMarkdown', () => {
  it('groups multiple fragments by category and deduplicates identical bullets', () => {
    const md = formatChangelogMarkdown([
      {
        body: '### Новое\n- Справочник `/help`\n\n### Исправления\n- Исправлен баг лечения',
        name: '2026-12-24-help.md',
      },
      {
        body: '### Баланс\n- Снижена стоимость заклинания\n\n### Исправления\n- Исправлен баг лечения\n- Исправлена ошибка башни',
        name: '2026-12-25-balance.md',
      },
    ]);

    expect(md).toBe(
      `## 🚀 Вышло обновление

### ✨ Новое
- Справочник \`/help\`

### ⚖️ Баланс
- Снижена стоимость заклинания

### 🐛 Исправления
- Исправлен баг лечения
- Исправлена ошибка башни`,
    );
  });

  it('formats fallback message when there are no new fragments or only server changes', () => {
    expect(formatChangelogMarkdown([])).toBe(
      `## 🛠 Обновление сервера\n\n- ${FALLBACK_SERVER_LINE}`,
    );

    const serverOnlyMd = formatChangelogMarkdown([
      { body: '### Серверная часть\n- Оптимизирован Docker-образ', name: '2026-12-24-docker.md' },
    ]);
    expect(serverOnlyMd).toBe('## 🛠 Обновление сервера\n\n- Оптимизирован Docker-образ');
  });

  it('preserves GitHub-flavored markdown formatting and asterisk bullets for Telegram Rich Messages', () => {
    const md = formatChangelogMarkdown([
      {
        body: '### Исправления\n* Проверка `max_hp < 0 && min_hp > 0` для **воина** (v2)\n-   ',
        name: '2026-12-24-fix.md',
      },
    ]);
    expect(md).toContain('- Проверка `max_hp < 0 && min_hp > 0` для **воина** (v2)');
    expect(md).not.toContain('\n-\n');
  });

  it('truncates output at MAX_BULLETS and caps long bullets safely', () => {
    const bullets = Array.from(
      { length: MAX_BULLETS + 4 },
      (_, i) => `- Пункт ${i + 1}: ${'А'.repeat(300)}`,
    ).join('\n');

    const md = formatChangelogMarkdown([
      { body: `### Новое\n${bullets}`, name: '2026-12-24-big.md' },
    ]);

    expect(md).toContain(`- Пункт ${MAX_BULLETS}:`);
    expect(md).not.toContain(`- Пункт ${MAX_BULLETS + 1}:`);
    expect(md).toContain('…и ещё 4 изменений');
    expect(md.length).toBeLessThan(3500);
  });
});
