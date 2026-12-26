import { CharModel } from '@/models/character';

export const id = '20261226_001_prune_removed_skills';

export const REMOVED_SKILL_REFUNDS: Readonly<Record<string, readonly number[]>> = {
  help: [10, 20, 30, 40, 60, 80],
  cripplingShot: [10, 20, 30],
  poisonArrow: [10, 20, 30],
  survivalInstinct: [10, 20, 30],
  ricochet: [10, 20, 30, 40, 60, 80],
  shakeUp: [10, 20, 30],
  vitalStrike: [10, 20, 30],
  unyielding: [10, 20, 30],
  desperateFury: [10, 20, 30],
};

export interface PruneRemovedSkillsResult {
  skills: Record<string, number>;
  passiveSkills: Record<string, number>;
  refund: number;
  changed: boolean;
}

export function pruneRemovedSkills(
  skills: Readonly<Record<string, number | undefined>> = {},
  passiveSkills: Readonly<Record<string, number | undefined>> = {},
): PruneRemovedSkillsResult {
  const cleaned = {
    skills: { ...skills } as Record<string, number | undefined>,
    passiveSkills: { ...passiveSkills } as Record<string, number | undefined>,
  };
  let refund = 0;
  let changed = false;

  for (const map of [cleaned.skills, cleaned.passiveSkills]) {
    for (const [removedId, costs] of Object.entries(REMOVED_SKILL_REFUNDS)) {
      if (!(removedId in map)) continue;

      const level = map[removedId];
      delete map[removedId];
      changed = true;

      if (typeof level === 'number' && Number.isFinite(level) && level > 0) {
        const paidLevels = Math.min(Math.floor(level), costs.length);
        for (let index = 0; index < paidLevels; index++) {
          refund += costs[index] ?? 0;
        }
      }
    }
  }

  return {
    skills: cleaned.skills as Record<string, number>,
    passiveSkills: cleaned.passiveSkills as Record<string, number>,
    refund,
    changed,
  };
}

export async function up(): Promise<void> {
  for await (const character of CharModel.find({}).cursor()) {
    const { skills, passiveSkills, refund, changed } = pruneRemovedSkills(
      character.skills,
      character.passiveSkills,
    );

    if (!changed) continue;

    const update: { $set: Record<string, unknown>; $inc?: { bonus: number } } = {
      $set: { skills, passiveSkills },
    };
    if (refund > 0) {
      update.$inc = { bonus: refund };
    }

    await CharModel.updateOne({ _id: character._id }, update);
  }
}
