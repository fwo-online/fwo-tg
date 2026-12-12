import { describe, expect, it } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseGuideInline, parseGuideMarkdown } from '@fwo/shared';

describe('guide markdown parser', () => {
  it('parses inline bold and code spans', () => {
    expect(parseGuideInline('Обычный **жирный** и `код` текст')).toEqual([
      { type: 'text', text: 'Обычный ' },
      { type: 'bold', text: 'жирный' },
      { type: 'text', text: ' и ' },
      { type: 'code', text: 'код' },
      { type: 'text', text: ' текст' },
    ]);

    expect(parseGuideInline('')).toEqual([]);
  });

  it('parses headings, paragraphs, lists and CRLF line endings', () => {
    const md = [
      '# Заголовок',
      '',
      'Первый абзац',
      'продолжение **абзаца**.',
      '',
      '## Раздел',
      '',
      '- **Пункт 1** — описание',
      '- Команда `/help`',
    ].join('\r\n');

    expect(parseGuideMarkdown('sample', md)).toEqual({
      id: 'sample',
      title: 'Заголовок',
      blocks: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'Первый абзац продолжение ' },
            { type: 'bold', text: 'абзаца' },
            { type: 'text', text: '.' },
          ],
        },
        { type: 'heading', text: 'Раздел' },
        {
          type: 'list',
          items: [
            [
              { type: 'bold', text: 'Пункт 1' },
              { type: 'text', text: ' — описание' },
            ],
            [
              { type: 'text', text: 'Команда ' },
              { type: 'code', text: '/help' },
            ],
          ],
        },
      ],
    });
  });

  it('parses all docs/guide/*.md files with valid titles and content', () => {
    const guideDir = resolve(import.meta.dir, '../../docs/guide');
    const files = readdirSync(guideDir)
      .filter((name) => name.endsWith('.md'))
      .sort();

    expect(files.length).toBeGreaterThanOrEqual(5);

    for (const file of files) {
      const content = readFileSync(resolve(guideDir, file), 'utf-8');
      const section = parseGuideMarkdown(file, content);

      expect(section.title.length).toBeGreaterThan(0);
      expect(section.blocks.length).toBeGreaterThan(0);
    }
  });
});
