import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test';
import { CharacterClass, ItemWear, QuestType } from '@fwo/shared';
import * as characterApi from '@/api/character';
import { profsData } from '@/data/profs';
import { ItemModel } from '@/models/item';
import TestUtils from '@/utils/testUtils';
import { CharacterService } from './CharacterService';

describe('CharacterService', () => {
  let character: CharacterService;

  beforeEach(async () => {
    const char = await TestUtils.createCharacter({
      prof: CharacterClass.Warrior,
      harks: { str: 20, dex: 20, wis: 20, int: 20, con: 20 },
    });

    character = await CharacterService.getCharacterById(char.id);
    // @ts-expect-error
    spyOn(character, 'saveToDb').mockImplementation(async () => character.charObj);
  });

  afterEach(() => {
    mock.restore();
  });

  it('should create character and equip starter weapon in MainHand', async () => {
    const starterItem = { _id: 'item-1', code: 'wooden_sword' } as any;
    const createdChar = { id: 'char-new-1', owner: 'owner-1' } as any;
    const finalChar = { ...createdChar, items: [starterItem] } as any;

    spyOn(characterApi, 'deactivateOtherCharacters').mockResolvedValue(undefined as any);
    spyOn(characterApi, 'createCharacter').mockResolvedValue(createdChar);
    spyOn(ItemModel, 'firstCreate').mockResolvedValue(starterItem);
    const updateSpy = spyOn(characterApi, 'updateCharacter').mockResolvedValue(undefined as any);
    spyOn(characterApi, 'findCharacter').mockResolvedValue(finalChar);

    const result = await CharacterService.createCharacter({
      nickname: 'Novice',
      prof: CharacterClass.Warrior,
      sex: 'male',
      owner: 'owner-1',
      harks: { str: 5, dex: 5, wis: 5, int: 5, con: 5 },
      magics: {},
    });

    expect(updateSpy).toHaveBeenCalledWith('char-new-1', {
      items: [starterItem],
      equipment: { [ItemWear.MainHand]: starterItem },
    });
    expect(result).toBe(finalChar);
  });

  it('should add free correctly', async () => {
    await character.attributes.increaseAttributes({
      ...character.charObj.harks,
      str: character.charObj.harks.str + 2,
    });

    expect(character.resources.free).toEqual(8);
    await character.resources.addResources({ exp: 3000 });

    await character.attributes.increaseAttributes({
      ...character.charObj.harks,
      str: character.charObj.harks.str + 2,
    });
    expect(character.resources.free).toEqual(16);

    await character.resources.addResources({ exp: 6000 });

    expect(character.resources.free).toEqual(26);
  });

  it('should reset attributes', async () => {
    await character.attributes.resetAttributes();

    expect(character.attributes.attributes).toMatchObject(profsData[character.class].hark);
  });

  describe('CharacterQuests', () => {
    beforeEach(async () => {
      const char = await TestUtils.createCharacter({
        prof: CharacterClass.Warrior,
        harks: { str: 20, dex: 20, wis: 20, int: 20, con: 20 },
        weapon: {
          passive: {
            name: 'test',
            level: 1,
            unlocked: false,
            quest: { goal: 10, progress: 0, type: QuestType.Damage },
          },
        },
      });

      character = await CharacterService.getCharacterById(char.id);
      // @ts-expect-error
      spyOn(character, 'saveToDb').mockImplementation(async () => character.charObj);
    });

    it.skip('should update quest', async () => {
      // @ts-expect-error
      await character.quests.updateQuestProgress({ damage: 1 });

      expect(character.inventory.items[0]).toMatchObject({
        passive: {
          name: 'test',
          level: 1,
          unlocked: false,
          quest: { goal: 10, progress: 1, type: QuestType.Damage },
        },
      });
    });

    it.skip('should complete quest', async () => {
      // @ts-expect-error
      await character.quests.updateQuestProgress({ damage: 12 });

      expect(character.inventory.items[0]).toMatchObject({
        passive: {
          name: 'test',
          level: 1,
          unlocked: true,
          quest: { goal: 10, progress: 10, type: QuestType.Damage },
        },
      });
    });
  });
});
