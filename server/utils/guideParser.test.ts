import { describe, expect, it } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

describe('docs/guide markdown files', () => {
  it('all guide markdown files have a top-level title and body content', () => {
    const guideDir = resolve(import.meta.dir, '../../docs/guide');
    const files = readdirSync(guideDir)
      .filter((name) => name.endsWith('.md'))
      .sort();

    expect(files.length).toBeGreaterThanOrEqual(5);

    for (const file of files) {
      const normalized = readFileSync(resolve(guideDir, file), 'utf-8')
        .replace(/\r\n/g, '\n')
        .trim();
      const match = normalized.match(/^#\s+(.+)\n+([\s\S]*)$/);

      expect(match).not.toBeNull();
      expect(match?.[1]?.trim().length).toBeGreaterThan(0);
      expect(match?.[2]?.trim().length).toBeGreaterThan(0);
    }
  });
});
