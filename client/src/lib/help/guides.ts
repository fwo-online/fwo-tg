import startMd from '../../../../docs/guide/01-start.md?raw';
import combatMd from '../../../../docs/guide/02-combat.md?raw';
import progressionMd from '../../../../docs/guide/03-progression.md?raw';
import modesMd from '../../../../docs/guide/04-modes.md?raw';
import economyClansMd from '../../../../docs/guide/05-economy-clans.md?raw';

export interface GuideEntry {
  id: string;
  shortTitle: string;
  title: string;
  source: string;
}

const extractGuide = (id: string, shortTitle: string, raw: string): GuideEntry => {
  const normalized = raw.replace(/\r\n/g, '\n').trim();
  const match = normalized.match(/^#\s+(.+)\n+([\s\S]*)$/);

  return {
    id,
    shortTitle,
    title: match ? match[1].trim() : shortTitle,
    source: match ? match[2].trim() : normalized,
  };
};

export const guides: GuideEntry[] = [
  extractGuide('start', 'Старт', startMd),
  extractGuide('combat', 'Бой', combatMd),
  extractGuide('progression', 'Классы', progressionMd),
  extractGuide('modes', 'Режимы', modesMd),
  extractGuide('economy', 'Мир и кланы', economyClansMd),
];
