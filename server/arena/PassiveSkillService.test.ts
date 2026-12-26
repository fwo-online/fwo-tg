import { describe, expect, it } from 'bun:test';
import { CharacterClass } from '@fwo/shared';
import arena from '@/arena';
import BranchService from '@/arena/BranchService';
import PassiveSkillService from '@/arena/PassiveSkillService';
import TestUtils from '@/utils/testUtils';

describe('PassiveSkillService', () => {
  const hiddenFromCatalog = [
    'chopWeapon',
    'cutWeapon',
    'healingWeapon',
    'rangeWeapon',
    'stunWeapon',
    'thrustWeapon',
    'divineWill',
    'fatesMiss',
    'eagleEye',
    'lacerate',
  ];

  it('omits weapon masteries and permanent effects from the default catalog', () => {
    const names = PassiveSkillService.getPassiveSkillList().map((skill) => skill.name);
    for (const id of hiddenFromCatalog) {
      expect(names).not.toContain(id);
    }
    expect(names).toContain('criticalStrike');
  });

  it('omits hidden entries even when requested by id, without removing their lookup', () => {
    const names = PassiveSkillService.getPassiveSkillList([
      ...hiddenFromCatalog,
      'criticalStrike',
    ]).map((skill) => skill.name);
    expect(names).toEqual(['criticalStrike']);
    for (const id of hiddenFromCatalog) {
      expect(PassiveSkillService.getPassiveSkillById(id).name).toBe(id);
    }
  });

  it('lists sweepingBlow for warriors and keeps weapon passives out of the catalog', () => {
    expect(
      PassiveSkillService.getPassiveSkillListByClass(CharacterClass.Warrior).map(
        (skill) => skill.name,
      ),
    ).toContain('sweepingBlow');

    const catalogNames = PassiveSkillService.getPassiveSkillList().map((skill) => skill.name);
    expect(catalogNames).not.toContain('eagleEye');
    expect(catalogNames).not.toContain('lacerate');
  });

  it('should allow archer to learn momentum and criticalStrike', async () => {
    const charDoc = await TestUtils.createCharacter({
      prof: CharacterClass.Archer,
      bonus: 100,
    });
    const char = arena.characters[charDoc.id];

    await expect(PassiveSkillService.learnPassiveSkill(char, 'momentum')).rejects.toThrow(
      'невыбранной',
    );
    await BranchService.selectBranch(char, 'barrage');
    await PassiveSkillService.learnPassiveSkill(char, 'momentum');
    expect(char.charObj.passiveSkills.momentum).toBe(1);
    expect(char.resources.bonus).toBe(90); // 100 - 10 (lvl 1 cost)

    await PassiveSkillService.learnPassiveSkill(char, 'criticalStrike');
    expect(char.charObj.passiveSkills.criticalStrike).toBe(1);
    expect(char.resources.bonus).toBe(80); // 90 - 10 (lvl 1 cost)
  });

  it('allows learning eagleEye directly without a selected branch', async () => {
    const charDoc = await TestUtils.createCharacter({
      prof: CharacterClass.Archer,
      bonus: 100,
    });
    const char = arena.characters[charDoc.id];

    await PassiveSkillService.learnPassiveSkill(char, 'eagleEye');
    expect(char.charObj.passiveSkills.eagleEye).toBe(1);
    expect(char.resources.bonus).toBe(90); // 100 - 10 (lvl 1 cost)

    const eagleEye = PassiveSkillService.getPassiveSkillById('eagleEye');
    expect(eagleEye.classList).toEqual({ l: 1 });
    expect(eagleEye.bonusCost).toEqual([10, 20, 30]);
    expect(eagleEye.branches ?? []).toEqual([]);

    const lacerate = PassiveSkillService.getPassiveSkillById('lacerate');
    expect(lacerate.bonusCost).toEqual([]);
    expect(lacerate.branches ?? []).toEqual([]);
  });

  it('keeps shared weapon mastery branch-free and checks bonus', async () => {
    const doc = await TestUtils.createCharacter({ prof: CharacterClass.Warrior, bonus: 30 });
    const char = arena.characters[doc.id];
    await PassiveSkillService.learnPassiveSkill(char, 'chopWeapon');
    expect(char.charObj.passiveSkills.chopWeapon).toBe(1);
    await expect(PassiveSkillService.learnPassiveSkill(char, 'chopWeapon')).rejects.toThrow(
      'бонусов',
    );
    const archerDoc = await TestUtils.createCharacter({
      prof: CharacterClass.Archer,
      bonus: 100,
    });
    const archer = arena.characters[archerDoc.id];
    await expect(PassiveSkillService.learnPassiveSkill(archer, 'fieldMedic')).rejects.toThrow(
      'невыбранной',
    );
    await BranchService.selectBranch(archer, 'scout');
    await PassiveSkillService.learnPassiveSkill(archer, 'fieldMedic');
  });

  it('should reject non-archer from learning archer-specific passive skills', async () => {
    const warriorDoc = await TestUtils.createCharacter({
      prof: CharacterClass.Warrior,
      bonus: 100,
    });
    const warrior = arena.characters[warriorDoc.id];

    await expect(PassiveSkillService.learnPassiveSkill(warrior, 'momentum')).rejects.toThrow(
      'Умение недоступно для твоего класса',
    );

    await expect(PassiveSkillService.learnPassiveSkill(warrior, 'criticalStrike')).rejects.toThrow(
      'Умение недоступно для твоего класса',
    );
  });

  it('should reject learning beyond max level 6', async () => {
    const charDoc = await TestUtils.createCharacter({
      prof: CharacterClass.Archer,
      bonus: 1000,
    });
    const char = arena.characters[charDoc.id];

    // Learn all 6 levels
    for (let i = 1; i <= 6; i++) {
      await PassiveSkillService.learnPassiveSkill(char, 'criticalStrike');
      expect(char.charObj.passiveSkills.criticalStrike).toBe(i);
    }

    // 7th level should fail
    await expect(PassiveSkillService.learnPassiveSkill(char, 'criticalStrike')).rejects.toThrow(
      'имеет максимальный уровень',
    );
  });

  it('should return classList in toObject', () => {
    const momentumData = PassiveSkillService.getPassiveSkillById('momentum');
    expect(momentumData.classList).toEqual({ l: 1 });
    expect(momentumData.bonusCost.length).toBe(3);

    const critData = PassiveSkillService.getPassiveSkillById('criticalStrike');
    expect(critData.classList).toEqual({ l: 1 });
    expect(critData.bonusCost.length).toBe(6);
  });
});
