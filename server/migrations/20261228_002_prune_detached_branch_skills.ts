import { type BranchKey, CharacterClass, hasSelectedBranchForProf } from '@fwo/shared';
import { CharModel } from '@/models/character';

export const id = '20261228_002_prune_detached_branch_skills';

export interface DetachedAbilityRule {
  field: 'skills' | 'passiveSkills';
  requiredProf: CharacterClass;
  requiredBranch: BranchKey;
  bonusCost: readonly number[];
}

/**
 * Умения, которые в PR #617 не были удалены из игры, но были откреплены от части веток/классов:
 * - huntersMark: убрана из ветки `scout`, осталась только у Лучника в `marksman`
 * - disarm: убрано из ветки `scout` и у класса Лучник, осталось только у Воина в `duelist`
 */
export const DETACHED_BRANCH_ABILITIES: Readonly<Record<string, DetachedAbilityRule>> = {
  huntersMark: {
    field: 'passiveSkills',
    requiredProf: CharacterClass.Archer,
    requiredBranch: 'marksman',
    bonusCost: [10, 20, 30],
  },
  disarm: {
    field: 'skills',
    requiredProf: CharacterClass.Warrior,
    requiredBranch: 'duelist',
    bonusCost: [10, 20, 30, 40, 60, 80],
  },
};

export interface PruneDetachedBranchSkillsInput {
  prof: CharacterClass | string;
  branches?: readonly BranchKey[] | null;
  skills?: Readonly<Record<string, number | undefined>> | null;
  passiveSkills?: Readonly<Record<string, number | undefined>> | null;
}

export interface PruneDetachedBranchSkillsResult {
  skills: Record<string, number>;
  passiveSkills: Record<string, number>;
  refund: number;
  changed: boolean;
}

export function pruneDetachedBranchSkills(
  input: PruneDetachedBranchSkillsInput,
): PruneDetachedBranchSkillsResult {
  const branches = input.branches ?? [];
  const cleaned = {
    skills: { ...(input.skills ?? {}) } as Record<string, number | undefined>,
    passiveSkills: { ...(input.passiveSkills ?? {}) } as Record<string, number | undefined>,
  };
  let refund = 0;
  let changed = false;

  for (const [abilityId, rule] of Object.entries(DETACHED_BRANCH_ABILITIES)) {
    const map = cleaned[rule.field];
    if (!(abilityId in map)) continue;

    const isAllowed =
      input.prof === rule.requiredProf &&
      hasSelectedBranchForProf(input.prof, branches, { branches: [rule.requiredBranch] });
    if (isAllowed) continue;

    const level = map[abilityId];
    delete map[abilityId];
    changed = true;

    if (typeof level === 'number' && Number.isFinite(level) && level > 0) {
      const paidLevels = Math.min(Math.floor(level), rule.bonusCost.length);
      for (let index = 0; index < paidLevels; index++) {
        refund += rule.bonusCost[index] ?? 0;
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
  const query = {
    $or: Object.entries(DETACHED_BRANCH_ABILITIES).map(([abilityId, rule]) => ({
      [`${rule.field}.${abilityId}`]: { $exists: true },
    })),
  };

  for await (const character of CharModel.find(query).cursor()) {
    const { skills, passiveSkills, refund, changed } = pruneDetachedBranchSkills({
      prof: character.prof,
      branches: character.branches,
      skills: character.skills,
      passiveSkills: character.passiveSkills,
    });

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
