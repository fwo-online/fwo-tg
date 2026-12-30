import { beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { CharacterClass } from '@fwo/shared';
import { profsData } from '@/data/profs';
import { registerGlobals } from '@/utils/registerGlobals';
import TestUtils from '@/utils/testUtils';
import BranchService from './BranchService';
import { CharacterService } from './CharacterService/CharacterService';
import MagicService from './MagicService';

registerGlobals();

describe('MagicService with branches', () => {
  let mage: CharacterService;
  let priest: CharacterService;

  beforeEach(async () => {
    const mageChar = await TestUtils.createCharacter({
      prof: CharacterClass.Mage,
      harks: { str: 10, dex: 10, wis: 20, int: 20, con: 10 },
    });
    mage = await CharacterService.getCharacterById(mageChar.id);
    // @ts-expect-error
    spyOn(mage, 'saveToDb').mockImplementation(async () => mage.charObj);

    const priestChar = await TestUtils.createCharacter({
      prof: CharacterClass.Priest,
      harks: { str: 10, dex: 10, wis: 20, int: 20, con: 10 },
    });
    priest = await CharacterService.getCharacterById(priestChar.id);
    // @ts-expect-error
    spyOn(priest, 'saveToDb').mockImplementation(async () => priest.charObj);
  });

  describe('learnSpecificMagic', () => {
    beforeEach(async () => {
      await BranchService.selectBranch(mage, 'elements');
      await mage.resources.addResources({ bonus: 50 });
    });

    it('should learn magic with 100% chance and deduct bonus', async () => {
      // magicArrow is lvl 1, cost = 1^2 = 1
      const initialBonus = mage.resources.bonus;
      const learned = await MagicService.learnSpecificMagic(mage, 'magicArrow');

      expect(learned.name).toBe('magicArrow');
      expect(mage.magics.magicArrow).toBe(1);
      expect(mage.resources.bonus).toBe(initialBonus - 10);
    });

    it('should throw if magic is not from selected branch', async () => {
      // poisonBreath is in darkness branch
      expect(MagicService.learnSpecificMagic(mage, 'poisonBreath')).rejects.toThrow(
        'Заклинание принадлежит невыбранной ветке специализации',
      );
    });

    it('should throw if character level is too low for magic circle', async () => {
      // fireRain is lvl 3, requires character lvl 5 (ceil(5/2) = 3)
      expect(mage.lvl).toBe(1);
      expect(MagicService.learnSpecificMagic(mage, 'fireRain')).rejects.toThrow(
        'Слишком низкий уровень персонажа для этого круга магии',
      );
    });

    it('should throw if not enough bonus', async () => {
      // Spend all bonus
      await mage.resources.takeResources({ bonus: mage.resources.bonus });
      expect(MagicService.learnSpecificMagic(mage, 'magicArrow')).rejects.toThrow(
        'Недостаточно очков бонусов',
      );
    });

    it('should level up magic up to max level (3)', async () => {
      await MagicService.learnSpecificMagic(mage, 'magicArrow');
      expect(mage.magics.magicArrow).toBe(1);

      await MagicService.learnSpecificMagic(mage, 'magicArrow');
      expect(mage.magics.magicArrow).toBe(2);

      await MagicService.learnSpecificMagic(mage, 'magicArrow');
      expect(mage.magics.magicArrow).toBe(3);

      expect(MagicService.learnSpecificMagic(mage, 'magicArrow')).rejects.toThrow(
        'Заклинание уже развито до максимального уровня',
      );
    });

    describe('hybrid spells (multi-school)', () => {
      it('should allow learning hybrid spell from either branch (frostTouch in elements or darkness)', async () => {
        // Mage has 'elements' branch: can learn frostTouch
        const learnedInElements = await MagicService.learnSpecificMagic(mage, 'frostTouch');
        expect(learnedInElements.name).toBe('frostTouch');
        expect(mage.magics.frostTouch).toBe(1);

        // Another mage with 'darkness' branch can ALSO learn frostTouch
        const darkMageChar = await TestUtils.createCharacter({
          prof: CharacterClass.Mage,
          harks: { str: 10, dex: 10, wis: 20, int: 20, con: 10 },
        });
        const darkMage = await CharacterService.getCharacterById(darkMageChar.id);
        // @ts-expect-error
        spyOn(darkMage, 'saveToDb').mockImplementation(async () => darkMage.charObj);
        await BranchService.selectBranch(darkMage, 'darkness');
        await darkMage.resources.addResources({ bonus: 200 });

        const learnedInDarkness = await MagicService.learnSpecificMagic(darkMage, 'frostTouch');
        expect(learnedInDarkness.name).toBe('frostTouch');
        expect(darkMage.magics.frostTouch).toBe(1);
      });

      it('should allow priest with protection branch to learn dispel (hybrid with inquisition)', async () => {
        await BranchService.selectBranch(priest, 'protection');
        await priest.resources.addResources({ exp: 10000, bonus: 500 }); // lvl up to 3+
        expect(priest.lvl).toBeGreaterThanOrEqual(3);

        const dispel = await MagicService.learnSpecificMagic(priest, 'dispel');
        expect(dispel.name).toBe('dispel');
        expect(priest.magics.dispel).toBe(1);
      });

      it('should include hybrid spell in both branch spell lists', () => {
        const protectionMagics = MagicService.getBranchMagics(priest, 'protection');
        const inquisitionMagics = MagicService.getBranchMagics(priest, 'inquisition');

        expect(protectionMagics.some((m) => m.name === 'dispel')).toBe(true);
        expect(inquisitionMagics.some((m) => m.name === 'dispel')).toBe(true);
      });
    });
  });

  describe('starter cantrips', () => {
    const createFreshCharacter = async (prof: CharacterClass) => {
      const char = await TestUtils.createCharacter({
        prof,
        harks: { str: 10, dex: 10, wis: 20, int: 20, con: 10 },
      });

      return CharacterService.getCharacterById(char.id);
    };

    it('should grant starter cantrip to mage and priest on creation without mutating profsData', async () => {
      expect(mage.magics).toEqual({ magicSpark: 1 });
      expect(priest.magics).toEqual({ holySpark: 1 });

      const char = await TestUtils.createCharacter({ prof: CharacterClass.Mage });
      expect(char.magics).toEqual({ magicSpark: 1 });
      expect(char.magics).not.toBe(profsData.m.mag);
      expect(profsData.m.mag).toEqual({ magicSpark: 1 });
      expect(profsData.p.mag).toEqual({ holySpark: 1 });
    });

    it('should allow upgrading magicSpark without a branch and in any mage branch', async () => {
      for (const branch of [undefined, 'elements', 'darkness', 'arcana'] as const) {
        const char = await createFreshCharacter(CharacterClass.Mage);
        if (branch) {
          await BranchService.selectBranch(char, branch);
        }
        await char.resources.addResources({ bonus: 20 });

        await MagicService.learnSpecificMagic(char, 'magicSpark');
        expect(char.magics.magicSpark).toBe(2);

        await MagicService.learnSpecificMagic(char, 'magicSpark');
        expect(char.magics.magicSpark).toBe(3);
      }
    });

    it('should allow upgrading holySpark without a branch and in any priest branch', async () => {
      for (const branch of [undefined, 'holy', 'protection', 'inquisition'] as const) {
        const char = await createFreshCharacter(CharacterClass.Priest);
        if (branch) {
          await BranchService.selectBranch(char, branch);
        }
        await char.resources.addResources({ bonus: 20 });

        await MagicService.learnSpecificMagic(char, 'holySpark');
        expect(char.magics.holySpark).toBe(2);

        await MagicService.learnSpecificMagic(char, 'holySpark');
        expect(char.magics.holySpark).toBe(3);
      }
    });

    it('should forbid learning another class starter cantrip', async () => {
      await mage.resources.addResources({ bonus: 50 });
      await priest.resources.addResources({ bonus: 50 });

      await expect(MagicService.learnSpecificMagic(mage, 'holySpark')).rejects.toThrow(
        'Заклинание недоступно для вашего класса',
      );
      await expect(MagicService.learnSpecificMagic(priest, 'magicSpark')).rejects.toThrow(
        'Заклинание недоступно для вашего класса',
      );
    });
  });

  describe('resetMagics', () => {
    it('should reset all learned magics and branches, and refund bonus', async () => {
      await BranchService.selectBranch(mage, 'elements');
      await mage.resources.addResources({ bonus: 50 });

      const initialBonus = mage.resources.bonus;
      await MagicService.learnSpecificMagic(mage, 'magicArrow'); // -10
      await MagicService.learnSpecificMagic(mage, 'magicArrow'); // -10
      expect(mage.resources.bonus).toBe(initialBonus - 20);

      const resetResult = await MagicService.resetMagics(mage);
      // Only magicArrow rank 2 is refunded (2 * 10); starter magicSpark rank 1 is free.
      expect(resetResult.refundedBonus).toBe(20);
      expect(mage.magics).toEqual({ magicSpark: 1 });
      expect(mage.branches).toEqual([]);
      expect(mage.resources.bonus).toBe(initialBonus);
    });

    it('should preserve starter rank and refund only upgraded starter ranks', async () => {
      await mage.resources.addResources({ bonus: 50 });
      const initialBonus = mage.resources.bonus;

      await MagicService.learnSpecificMagic(mage, 'magicSpark'); // 1 -> 2, -10
      await MagicService.learnSpecificMagic(mage, 'magicSpark'); // 2 -> 3, -10
      expect(mage.resources.bonus).toBe(initialBonus - 20);

      const firstReset = await MagicService.resetMagics(mage);
      expect(firstReset.refundedBonus).toBe(20);
      expect(mage.magics).toEqual({ magicSpark: 1 });
      expect(mage.resources.bonus).toBe(initialBonus);

      const secondReset = await MagicService.resetMagics(mage);
      expect(secondReset.refundedBonus).toBe(0);
      expect(mage.magics).toEqual({ magicSpark: 1 });
      expect(mage.resources.bonus).toBe(initialBonus);
    });

    it('should keep starter cantrip for priest with no paid ranks', async () => {
      const resetResult = await MagicService.resetMagics(priest);

      expect(resetResult.refundedBonus).toBe(0);
      expect(priest.magics).toEqual({ holySpark: 1 });
    });
  });
});
