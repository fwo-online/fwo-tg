import { beforeAll, describe, expect, it } from 'bun:test';
import { BRANCHES, CharacterClass, getAbilityState, MAX_MAGIC_LVL } from '@fwo/shared';
import arena from '@/arena';
import AbilityTreeService from './AbilityTreeService';
import BranchService from './BranchService';
import type { CharacterService } from './CharacterService';
import MagicService from './MagicService';
import * as magics from './magics';
import PassiveSkillService from './PassiveSkillService';
import SkillService from './SkillService';

beforeAll(() => {
  arena.magics = magics;
});

const character = (
  prof: 'm' | 'w' | 'l' | 'p',
  branches: string[] = [],
  lvl = 1,
  bonus = 10000,
  magics: Record<string, number> = {},
) => {
  const char = {
    prof,
    class: prof,
    branches,
    lvl,
    bonus,
    magics,
    skills: {},
    passiveSkills: {},
    resources: { bonus },
    toObject: () => char,
  };
  return char as unknown as CharacterService;
};

const allAbilities = (tree: ReturnType<typeof AbilityTreeService.getTree>) =>
  Object.values(tree).flatMap((group) => group.branches.flatMap((branch) => branch.abilities));

const allBaseAbilities = (tree: ReturnType<typeof AbilityTreeService.getTree>) =>
  Object.values(tree).flatMap((group) => group.baseAbilities);

describe('read-only ability tree', () => {
  it('exposes all twelve branches grouped by class without changing the own-class catalog', () => {
    const mage = character('m');
    const tree = AbilityTreeService.getTree(mage);
    expect(Object.values(tree).map((group) => group.class)).toEqual(Object.values(CharacterClass));
    expect(
      Object.values(tree).flatMap((group) => group.branches.map((branch) => branch.id)),
    ).toEqual(
      Object.values(CharacterClass).flatMap((characterClass) =>
        Object.values(BRANCHES)
          .filter((branch) => branch.class === characterClass)
          .map((branch) => branch.id),
      ),
    );
    expect(BranchService.getBranchesInfo(mage).branches).toHaveLength(3);
    expect(tree[CharacterClass.Mage]?.branches[0]).toMatchObject({
      id: 'elements',
    });
    for (const group of Object.values(tree).filter(
      (group) => group.class !== CharacterClass.Mage,
    )) {
      expect(
        group.branches
          .flatMap((branch) => branch.abilities)
          .every((ability) => !ability.canLearn && !!ability.lockReason),
      ).toBe(true);
    }
    expect(
      Object.values(tree)
        .flatMap((group) => group.branches)
        .map((branch) => branch.abilities.length)
        .some(Boolean),
    ).toBe(true);
  });

  it('exposes branchless base abilities per class without duplicating them into branches', () => {
    const tree = AbilityTreeService.getTree(character('m'));

    const mageBase = tree[CharacterClass.Mage]?.baseAbilities ?? [];
    expect(mageBase.some((a) => a.kind === 'magic' && a.name === 'magicSpark')).toBe(true);
    expect(mageBase.every((a) => (a.branches?.length ?? 0) === 0)).toBe(true);
    expect(mageBase.map((a) => a.requiredLevel)).toEqual(
      [...mageBase].map((a) => a.requiredLevel).sort((a, b) => a - b),
    );
    expect(mageBase.find((a) => a.name === 'magicSpark')?.canLearn).toBe(true);

    const priestBase = tree[CharacterClass.Priest]?.baseAbilities ?? [];
    expect(priestBase.some((a) => a.kind === 'magic' && a.name === 'holySpark')).toBe(true);
    expect(priestBase.find((a) => a.name === 'holySpark')?.canLearn).toBe(false);

    const archerBase = tree[CharacterClass.Archer]?.baseAbilities ?? [];
    expect(archerBase.some((a) => a.kind === 'passive' && a.name === 'criticalStrike')).toBe(true);

    const baseAbilities = allBaseAbilities(tree);
    const baseKeys = baseAbilities.map((a) => `${a.kind}:${a.name}`);
    expect(new Set(baseKeys).size).toBe(baseKeys.length);

    const branchKeys = allAbilities(tree).map((a) => `${a.kind}:${a.name}`);
    for (const baseKey of baseKeys) {
      expect(branchKeys).not.toContain(baseKey);
    }
  });

  it('keeps magicArrow in elements and rockfall in inquisition', () => {
    const tree = AbilityTreeService.getTree(character('m'));
    const elements = tree[CharacterClass.Mage]?.branches.find((b) => b.id === 'elements');
    const inquisition = tree[CharacterClass.Priest]?.branches.find((b) => b.id === 'inquisition');

    expect(elements?.abilities.some((a) => a.kind === 'magic' && a.name === 'magicArrow')).toBe(
      true,
    );
    expect(inquisition?.abilities.some((a) => a.kind === 'magic' && a.name === 'rockfall')).toBe(
      true,
    );
    expect(elements?.abilities.some((a) => a.name === 'magicSpark')).toBe(false);
    expect(inquisition?.abilities.some((a) => a.name === 'holySpark')).toBe(false);
  });

  it('reflects selected branch eligibility without mutating the character', () => {
    const mage = character('m', ['elements']);
    const before = JSON.stringify(mage);
    const tree = AbilityTreeService.getTree(mage);
    const own = tree[CharacterClass.Mage];
    expect(own).toBeDefined();
    if (!own) throw new Error('Mage group missing');
    expect(
      own.branches
        .find((branch) => branch.id === 'elements')
        ?.abilities.some((ability) => ability.kind === 'magic' && ability.canLearn),
    ).toBe(true);
    expect(
      own.branches
        .find((branch) => branch.id === 'arcana')
        ?.abilities.every((ability) => !ability.canLearn),
    ).toBe(true);
    expect(JSON.stringify(mage)).toBe(before);
  });

  it('includes each branched catalog ability in matching branches and hides removed abilities', () => {
    const tree = AbilityTreeService.getTree(character('w'));
    const entries = allAbilities(tree);
    for (const magic of [
      ...MagicService.getMagicListByProf('m'),
      ...MagicService.getMagicListByProf('p'),
    ]) {
      for (const branch of magic.branches ?? []) {
        expect(
          Object.values(tree)
            .flatMap((group) => group.branches)
            .find((b) => b.id === branch)
            ?.abilities.some((a) => a.kind === 'magic' && a.name === magic.name),
        ).toBe(true);
      }
    }
    for (const skill of [
      ...SkillService.getSkillListByProf('w'),
      ...SkillService.getSkillListByProf('l'),
    ]) {
      expect(skill.branches?.length ?? 0).toBeLessThanOrEqual(1);
      for (const branch of skill.branches ?? []) {
        expect(
          Object.values(tree)
            .flatMap((group) => group.branches)
            .find((b) => b.id === branch)
            ?.abilities.some((a) => a.kind === 'skill' && a.name === skill.name),
        ).toBe(true);
      }
    }
    for (const passive of [
      ...PassiveSkillService.getPassiveSkillListByClass(CharacterClass.Warrior),
      ...PassiveSkillService.getPassiveSkillListByClass(CharacterClass.Archer),
      ...PassiveSkillService.getPassiveSkillListByClass(CharacterClass.Mage),
      ...PassiveSkillService.getPassiveSkillListByClass(CharacterClass.Priest),
    ]) {
      expect(passive.branches?.length ?? 0).toBeLessThanOrEqual(1);
      for (const branch of passive.branches ?? []) {
        expect(
          Object.values(tree)
            .flatMap((group) => group.branches)
            .find((b) => b.id === branch)
            ?.abilities.some((a) => a.kind === 'passive' && a.name === passive.name),
        ).toBe(true);
      }
    }

    const physicalEntries = entries.filter((ability) => ability.kind !== 'magic');
    const physicalKeys = physicalEntries.map((ability) => `${ability.kind}:${ability.name}`);
    expect(new Set(physicalKeys).size).toBe(physicalKeys.length);

    const berserker = tree[CharacterClass.Warrior]?.branches.find(
      (branch) => branch.id === 'berserker',
    );
    expect(
      berserker?.abilities.some(
        (ability) => ability.kind === 'passive' && ability.name === 'sweepingBlow',
      ),
    ).toBe(true);
    expect(
      Object.values(tree)
        .flatMap((group) => group.branches)
        .flatMap((branch) => branch.abilities)
        .find((ability) => ability.name === 'sweepingBlow')?.branches,
    ).toEqual(['berserker']);

    const warriorBranches = tree[CharacterClass.Warrior]?.branches ?? [];
    const expectedWarriorBranches = {
      guardian: ['passive:weightyArgument', 'skill:shieldBash', 'skill:shieldBlock'],
      berserker: ['passive:sweepingBlow', 'skill:berserk', 'skill:bloodthirst'],
      duelist: ['passive:riposte', 'skill:disarm', 'skill:parry'],
    };
    for (const [branchId, expected] of Object.entries(expectedWarriorBranches)) {
      const branch = warriorBranches.find((candidate) => candidate.id === branchId);
      expect(branch?.abilities).toHaveLength(3);
      expect(branch?.abilities.map((ability) => `${ability.kind}:${ability.name}`).sort()).toEqual(
        expected,
      );
    }

    for (const name of [
      'chopWeapon',
      'cutWeapon',
      'healingWeapon',
      'rangeWeapon',
      'stunWeapon',
      'thrustWeapon',
      'fatesMiss',
      'divineWill',
      'eagleEye',
      'lacerate',
      'ricochet',
      'survivalInstinct',
      'help',
      'cripplingShot',
      'poisonArrow',
      'shakeUp',
      'vitalStrike',
      'unyielding',
      'desperateFury',
    ]) {
      expect(entries.some((ability) => ability.name === name)).toBe(false);
    }
  });

  it('never offers foreign abilities and keeps shared spells within the owning branch class', () => {
    const tree = AbilityTreeService.getTree(character('m', ['elements'], 30));
    const foreign = Object.values(tree).filter((group) => group.class !== CharacterClass.Mage);
    expect(
      foreign.every((group) =>
        group.branches.flatMap((b) => b.abilities).every((ability) => !ability.canLearn),
      ),
    ).toBe(true);
    expect(
      tree[CharacterClass.Priest]?.branches
        .flatMap((b) => b.abilities)
        .find((a) => a.name === 'lightHeal')?.canLearn,
    ).toBe(false);
    expect(
      tree[CharacterClass.Mage]?.branches
        .flatMap((b) => b.abilities)
        .find((a) => a.name === 'lightHeal')?.canLearn,
    ).toBe(false);
  });

  it('unifies bonusCost, classList, rank, maxRank, nextCost, and requiredLevel across magic, skill, and passive', () => {
    const mage = character('m', ['elements'], 1, 15, { magicArrow: 1 });
    const tree = AbilityTreeService.getTree(mage);
    const elements = tree[CharacterClass.Mage]?.branches.find((b) => b.id === 'elements');

    const magicArrow = elements?.abilities.find((a) => a.name === 'magicArrow');
    expect(magicArrow).toBeDefined();
    if (!magicArrow) throw new Error('magicArrow missing');

    expect(magicArrow.bonusCost).toEqual([10, 10, 10]);
    expect(magicArrow.classList).toEqual({ m: 1 });
    expect(magicArrow.rank).toBe(1);
    expect(magicArrow.maxRank).toBe(MAX_MAGIC_LVL);
    expect(magicArrow.nextCost).toBe(10);
    expect(magicArrow.requiredLevel).toBe(1);
    expect(magicArrow.canLearn).toBe(true);

    const afterSpendState = getAbilityState(
      {
        class: 'm',
        lvl: 1,
        bonus: 5,
        branches: ['elements'],
        magics: { magicArrow: 2 },
      },
      magicArrow,
      'm',
    );
    expect(afterSpendState).toEqual({
      rank: 2,
      maxRank: 3,
      nextCost: 10,
      requiredLevel: 1,
      canLearn: false,
      lockReason: 'Не хватает бонусов',
    });
  });
});
