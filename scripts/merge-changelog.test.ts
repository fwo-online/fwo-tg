import { afterEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { mergeChangelogFragments } from './merge-changelog';

const tempDirs: string[] = [];

function createTempWorkspace(): { root: string; fragmentsDir: string; changelogPath: string } {
  const root = mkdtempSync(path.join(tmpdir(), 'fwo-changelog-merge-'));
  tempDirs.push(root);
  const fragmentsDir = path.join(root, 'changelog.d');
  mkdirSync(fragmentsDir, { recursive: true });
  return {
    changelogPath: path.join(root, 'CHANGELOG.md'),
    fragmentsDir,
    root,
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { force: true, recursive: true });
    }
  }
});

describe('mergeChangelogFragments', () => {
  it('does not modify CHANGELOG.md when changelog.d has only .gitkeep and README.md', () => {
    const { fragmentsDir, changelogPath } = createTempWorkspace();
    writeFileSync(path.join(fragmentsDir, '.gitkeep'), '', 'utf8');
    writeFileSync(path.join(fragmentsDir, 'README.md'), '# Usage\n', 'utf8');
    writeFileSync(changelogPath, '# Changelog\n', 'utf8');

    const result = mergeChangelogFragments({
      changelogPath,
      date: '2026-12-19',
      fragmentsDir,
      sha: 'a1b2c3d4e5f6',
    });

    expect(result).toEqual({ filesRemoved: [], merged: false });
    expect(readFileSync(changelogPath, 'utf8')).toBe('# Changelog\n');
    expect(existsSync(path.join(fragmentsDir, '.gitkeep'))).toBe(true);
    expect(existsSync(path.join(fragmentsDir, 'README.md'))).toBe(true);
  });

  it('merges multiple fragments in canonical category order, deduplicates bullets, preserves history, and removes processed files', () => {
    const { fragmentsDir, changelogPath } = createTempWorkspace();
    writeFileSync(path.join(fragmentsDir, '.gitkeep'), '', 'utf8');
    writeFileSync(
      path.join(fragmentsDir, '01-help.md'),
      `### Новое
- Добавлен справочник \`/help\`

### Исправления
- Исправлен баг лечения
`,
      'utf8',
    );
    writeFileSync(
      path.join(fragmentsDir, '02-balance.md'),
      `### Баланс
- Снижена стоимость заклинания

### Исправления
- Исправлен баг лечения
- Исправлена ошибка башни
`,
      'utf8',
    );
    writeFileSync(
      changelogPath,
      `# Changelog

## [0.8.0] - 2026-12-10

### Новое
- Старая фича
`,
      'utf8',
    );

    const result = mergeChangelogFragments({
      changelogPath,
      date: '2026-12-19',
      fragmentsDir,
      sha: 'a1b2c3d4e5f6',
    });

    expect(result).toEqual({
      filesRemoved: ['01-help.md', '02-balance.md'],
      merged: true,
      sectionId: '2026-12-19 (a1b2c3d)',
    });

    expect(readFileSync(changelogPath, 'utf8')).toBe(`# Changelog

## [2026-12-19 (a1b2c3d)]

### Новое
- Добавлен справочник \`/help\`

### Баланс
- Снижена стоимость заклинания

### Исправления
- Исправлен баг лечения
- Исправлена ошибка башни

## [0.8.0] - 2026-12-10

### Новое
- Старая фича
`);

    expect(existsSync(path.join(fragmentsDir, '01-help.md'))).toBe(false);
    expect(existsSync(path.join(fragmentsDir, '02-balance.md'))).toBe(false);
    expect(existsSync(path.join(fragmentsDir, '.gitkeep'))).toBe(true);
  });

  it('creates CHANGELOG.md with # Changelog heading when file does not exist yet', () => {
    const { fragmentsDir, changelogPath } = createTempWorkspace();
    writeFileSync(
      path.join(fragmentsDir, 'feature.md'),
      `### Новое
- Первое обновление
`,
      'utf8',
    );

    const result = mergeChangelogFragments({
      changelogPath,
      date: '2026-12-19',
      fragmentsDir,
      version: '0.9.0',
    });

    expect(result).toEqual({
      filesRemoved: ['feature.md'],
      merged: true,
      sectionId: '0.9.0',
    });
    expect(readFileSync(changelogPath, 'utf8')).toBe(`# Changelog

## [0.9.0] - 2026-12-19

### Новое
- Первое обновление
`);
  });
});
