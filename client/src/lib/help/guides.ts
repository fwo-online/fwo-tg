import { type GuideSection, parseGuideMarkdown } from '@fwo/shared';
import startMd from '../../../../docs/guide/01-start.md?raw';
import combatMd from '../../../../docs/guide/02-combat.md?raw';
import progressionMd from '../../../../docs/guide/03-progression.md?raw';
import modesMd from '../../../../docs/guide/04-modes.md?raw';
import economyClansMd from '../../../../docs/guide/05-economy-clans.md?raw';

export interface GuideEntry extends GuideSection {
  shortTitle: string;
}

export const guides: GuideEntry[] = [
  { ...parseGuideMarkdown('start', startMd), shortTitle: 'Старт' },
  { ...parseGuideMarkdown('combat', combatMd), shortTitle: 'Бой' },
  { ...parseGuideMarkdown('progression', progressionMd), shortTitle: 'Классы' },
  { ...parseGuideMarkdown('modes', modesMd), shortTitle: 'Режимы' },
  { ...parseGuideMarkdown('economy', economyClansMd), shortTitle: 'Мир и кланы' },
];
