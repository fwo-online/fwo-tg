import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test';
import {
  CharacterClass,
  ContractTier,
  ContractType,
  ItemComponent,
  ItemWear,
  QuestType,
} from '@fwo/shared';
import * as characterApi from '@/api/character';
import arena from '@/arena';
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
      sex: 'm',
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

  describe('cache loading', () => {
    it('deduplicates concurrent getCharacterById loads (singleflight)', async () => {
      const char = await TestUtils.createCharacter({});
      const id = char.id;
      delete arena.characters[id];

      const findSpy = spyOn(characterApi, 'findCharacter').mockImplementation(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
        return char as any;
      });

      const [first, second] = await Promise.all([
        CharacterService.getCharacterById(id),
        CharacterService.getCharacterById(id),
      ]);

      expect(findSpy).toHaveBeenCalledTimes(1);
      expect(first).toBe(second);
    });

    it('deduplicates concurrent getCharacter loads (singleflight)', async () => {
      const char = await TestUtils.createCharacter({});
      delete arena.characters[char.id];

      const findSpy = spyOn(characterApi, 'findCharacter').mockImplementation(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
        return char as any;
      });

      const [first, second] = await Promise.all([
        CharacterService.getCharacter(char.owner),
        CharacterService.getCharacter(char.owner),
      ]);

      expect(findSpy).toHaveBeenCalledTimes(1);
      expect(first).toBe(second);
    });
  });

  it('persistUpdate propagates DB errors and leaves cache unchanged', async () => {
    const char = await TestUtils.createCharacter({ gold: 100 });
    const service = new CharacterService(char as any);
    spyOn(characterApi, 'updateCharacter').mockRejectedValue(new Error('db down'));

    await expect(service.persistUpdate({ $inc: { gold: 1 } })).rejects.toThrow('db down');
    expect(service.charObj.gold).toBe(100);
  });

  it('persistUpdate syncs cache scalar fields from DB document and preserves populated relations', async () => {
    const char = await TestUtils.createCharacter({
      gold: 100,
      exp: 10,
      bonus: 2,
      weapon: { type: 'chop' },
    });
    await TestUtils.createClan(char as any);
    const service = new CharacterService(char as any);
    const itemsBefore = service.charObj.items;
    const equipmentBefore = service.charObj.equipment;
    const clanBefore = service.charObj.clan;

    const updateSpy = spyOn(characterApi, 'updateCharacter').mockResolvedValue({
      gold: 150,
      exp: 20,
      bonus: 7,
    } as any);

    await service.persistUpdate({ $inc: { gold: 50 } });

    expect(updateSpy).toHaveBeenCalledTimes(1);
    expect(service.charObj.gold).toBe(150);
    expect(service.charObj.exp).toBe(20);
    expect(service.charObj.bonus).toBe(7);
    expect(service.charObj.items).toBe(itemsBefore);
    expect(service.charObj.equipment).toBe(equipmentBefore);
    expect(service.charObj.clan).toBe(clanBefore);
    expect(service.charObj.clan).toBeDefined();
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

    describe('claimContract', () => {
      const createCharacterWithContract = async () => {
        const char = await TestUtils.createCharacter({
          gold: 100,
          exp: 0,
          bonus: 0,
          free: 10,
          contracts: [
            {
              type: ContractType.Damage,
              tier: ContractTier.EASY,
              goal: 10,
              progress: 10,
              claimed: false,
              gold: 200,
              exp: 3500,
              components: { wood: 2 },
            },
          ],
        });

        return CharacterService.getCharacterById(char.id);
      };

      it('начисляет награду атомарно в БД и синхронизирует кэш', async () => {
        const service = await createCharacterWithContract();
        const claimSpy = spyOn(characterApi, 'claimContractReward').mockResolvedValue({} as any);

        await service.quests.claimContract(0);

        expect(claimSpy).toHaveBeenCalledTimes(1);
        expect(claimSpy).toHaveBeenCalledWith(service.id, 0, 10, {
          gold: 200,
          exp: 3500,
          bonus: 35,
          free: 10,
          components: { wood: 2 },
        });
        expect(service.charObj.contracts[0].claimed).toBe(true);
        expect(service.resources.gold).toBe(300);
        expect(service.resources.exp).toBe(3500);
        expect(service.resources.bonus).toBe(35);
        expect(service.resources.free).toBe(20);
        expect(service.resources.components.get(ItemComponent.Wood)).toBe(2);
      });

      it('не меняет кэш, если атомарный апдейт не прошёл', async () => {
        const service = await createCharacterWithContract();
        spyOn(characterApi, 'claimContractReward').mockResolvedValue(null);

        await expect(service.quests.claimContract(0)).rejects.toThrow(
          'Контракт не может быть получен',
        );

        expect(service.charObj.contracts[0].claimed).toBe(false);
        expect(service.resources.gold).toBe(100);
        expect(service.resources.exp).toBe(0);
        expect(service.resources.bonus).toBe(0);
        expect(service.resources.free).toBe(10);
        expect(service.resources.components.get(ItemComponent.Wood)).toBeUndefined();
      });

      it('не начисляет награду повторно при повторном запросе', async () => {
        const service = await createCharacterWithContract();
        const claimSpy = spyOn(characterApi, 'claimContractReward').mockResolvedValue({} as any);

        await service.quests.claimContract(0);

        await expect(service.quests.claimContract(0)).rejects.toThrow('Награда уже получена');
        expect(claimSpy).toHaveBeenCalledTimes(1);
        expect(service.resources.gold).toBe(300);
        expect(service.resources.exp).toBe(3500);
      });
    });
  });
});
