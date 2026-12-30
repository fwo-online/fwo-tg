import { CharacterClass } from '@fwo/shared';
import { type Prof, profsData } from '@/data/profs';
import { CharModel } from '@/models/character';

export const id = '20261230_001_grant_starter_magics';

export type StarterMagicsByProf = Partial<Record<Prof, Record<string, number>>>;

const PROF_TO_CHARACTER_CLASS: Record<Prof, CharacterClass> = {
  m: CharacterClass.Mage,
  p: CharacterClass.Priest,
  w: CharacterClass.Warrior,
  l: CharacterClass.Archer,
};

export function getStarterMagicsByProf(
  profs: Record<Prof, { mag?: Record<string, number> }> = profsData,
): StarterMagicsByProf {
  const result: StarterMagicsByProf = {};

  for (const prof of Object.keys(profs) as Prof[]) {
    const starterMagics = profs[prof].mag;
    if (starterMagics && Object.keys(starterMagics).length > 0) {
      result[prof] = starterMagics;
    }
  }

  return result;
}

export interface GrantStarterMagicsResult {
  magics: Record<string, number>;
  changed: boolean;
}

export function grantStarterMagics(
  prof: string,
  magics?: Readonly<Record<string, number | null | undefined>> | null,
  starterByProf: StarterMagicsByProf = getStarterMagicsByProf(),
): GrantStarterMagicsResult {
  const starterMagics = starterByProf[prof as Prof] ?? {};
  const nextMagics: Record<string, number | null | undefined> = { ...(magics ?? {}) };
  let changed = false;

  for (const [spell, lvl] of Object.entries(starterMagics)) {
    if (nextMagics[spell] === undefined || nextMagics[spell] === null) {
      nextMagics[spell] = lvl;
      changed = true;
    }
  }

  return { magics: nextMagics as Record<string, number>, changed };
}

export async function up(): Promise<void> {
  const starterByProf = getStarterMagicsByProf();

  for (const [prof, starterMagics] of Object.entries(starterByProf) as [
    Prof,
    Record<string, number>,
  ][]) {
    const spells = Object.keys(starterMagics);
    if (spells.length === 0) continue;

    const query = {
      prof: PROF_TO_CHARACTER_CLASS[prof],
      deleted: { $ne: true },
      $or: [
        ...spells.flatMap((spell) => [
          { [`magics.${spell}`]: { $exists: false } },
          { [`magics.${spell}`]: null },
        ]),
        { magics: null },
      ],
    };

    for await (const character of CharModel.find(query).cursor()) {
      const { magics, changed } = grantStarterMagics(
        character.prof,
        character.magics,
        starterByProf,
      );

      if (!changed) continue;

      await CharModel.updateOne({ _id: character._id }, { $set: { magics } });
    }
  }
}
