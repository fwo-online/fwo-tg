import type { CharacterClass, PassiveSkill } from '@fwo/shared';
import { withCharacterLock } from '@/utils/keyedLock';
import BranchService from './BranchService';
import type { CharacterService } from './CharacterService';
import ValidationError from './errors/ValidationError';
import * as passiveSkills from './passiveSkills';
import * as weaponMastery from './weaponMastery';

export type PassiveSkillNames = keyof typeof weaponMastery | keyof typeof passiveSkills;

const hiddenFromCatalog = new Set<PassiveSkillNames>([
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
]);

export default class PassiveSkillService {
  static passiveSkills = { ...weaponMastery, ...passiveSkills };

  static async learnPassiveSkill(char: CharacterService, id: string): Promise<CharacterService> {
    return withCharacterLock(char.id, async () => {
      if (!this.isPassiveSkill(id)) {
        throw new ValidationError('Неизвестное умение');
      }

      const passiveSkill = PassiveSkillService.passiveSkills[id];
      const charPassiveSkillLvl = char.passiveSkills[id] ?? 0;

      if (passiveSkill.profList) {
        if (!(char.prof in passiveSkill.profList)) {
          throw new ValidationError('Умение недоступно для твоего класса');
        }

        const requiredLvl = passiveSkill.profList[char.prof] ?? 0;
        if (char.lvl < requiredLvl) {
          throw new ValidationError('Твой уровень ниже уровня умения');
        }
      }

      if (!BranchService.hasSelectedBranch(char, passiveSkill)) {
        throw new ValidationError('Умение принадлежит невыбранной ветке специализации');
      }

      if (charPassiveSkillLvl + 1 > passiveSkill.bonusCost.length) {
        throw new ValidationError(`Умение ${passiveSkill.displayName} имеет максимальный уровень`);
      }
      if (passiveSkill.bonusCost[charPassiveSkillLvl] > char.resources.bonus) {
        throw new ValidationError('Не хватает бонусов');
      }
      await char.resources.takeResources({ bonus: passiveSkill.bonusCost[charPassiveSkillLvl] });

      await char.learnPassiveSkill(id, charPassiveSkillLvl + 1);
      return char;
    });
  }

  static isPassiveSkill(id: string): id is keyof typeof this.passiveSkills {
    return id in this.passiveSkills;
  }

  static toObject(
    passiveSkill: (typeof this.passiveSkills)[keyof typeof this.passiveSkills],
  ): PassiveSkill {
    return {
      name: passiveSkill.name,
      displayName: passiveSkill.displayName,
      description: passiveSkill.description,
      bonusCost: passiveSkill.bonusCost,
      effect: passiveSkill.effect,
      chance: passiveSkill.chance,
      classList: passiveSkill.profList,
      branches: passiveSkill.branches,
    };
  }

  static getPassiveSkillById(id: string) {
    if (!PassiveSkillService.isPassiveSkill(id)) {
      throw new Error();
    }

    return PassiveSkillService.toObject(PassiveSkillService.passiveSkills[id]);
  }

  static getPassiveSkillList(ids: string[] = Object.keys(PassiveSkillService.passiveSkills)) {
    return ids
      .filter((id) => !hiddenFromCatalog.has(id as PassiveSkillNames))
      .map(PassiveSkillService.getPassiveSkillById);
  }

  static getPassiveSkillListByClass(characterClass: CharacterClass) {
    return PassiveSkillService.getPassiveSkillList().filter(
      (passiveSkill) =>
        passiveSkill.bonusCost.length > 0 && (passiveSkill.classList?.[characterClass] ?? 0) > 0,
    );
  }
}
