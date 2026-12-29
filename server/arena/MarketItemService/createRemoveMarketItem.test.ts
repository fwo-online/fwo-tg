import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test';
import { ItemWear } from '@fwo/shared';
import mongoose, { Types } from 'mongoose';
import { CharacterService } from '@/arena/CharacterService';
import { MarketItemModel } from '@/models/market-item';
import TestUtils from '@/utils/testUtils';
import { MarketItemService } from './MarketItemService';

const session = {} as any;

const createLoot = () => ({
  _id: new Types.ObjectId(),
  id: 'loot-1',
  code: 'wooden_sword',
  info: { name: 'Меч', case: 'Мечом' },
  price: 1000,
});

const mockFindById = (marketItem: unknown) => {
  const query = Promise.resolve(marketItem) as any;
  query.populate = () => query;
  return spyOn(MarketItemModel, 'findById').mockReturnValue(query);
};

const mockTransaction = () => {
  return spyOn(mongoose.connection, 'transaction').mockImplementation(async (fn: any) =>
    fn(session),
  );
};

describe('MarketItemService.createMarketItem', () => {
  afterEach(() => {
    mock.restore();
  });

  const setup = async () => {
    const char = await TestUtils.createCharacter({ weapon: {} });
    const character = await CharacterService.getCharacterById(char.id);
    const itemID = character.inventory.items[0].id;
    await character.inventory.unEquipItem(itemID);

    return { char, character, itemID };
  };

  it('удаляет предмет из инвентаря и создаёт лот в одной транзакции', async () => {
    const { character, itemID } = await setup();
    const createdObject = { _id: new Types.ObjectId(), price: 1000, sold: false };
    const createSpy = spyOn(MarketItemModel, 'create').mockResolvedValue([
      { toObject: () => createdObject },
    ] as any);
    const transactionSpy = mockTransaction();
    const persistSpy = TestUtils.mockPersistence(character);

    const result = await MarketItemService.createMarketItem(character, itemID, 1000);

    expect(transactionSpy).toHaveBeenCalledTimes(1);
    expect(createSpy).toHaveBeenCalledWith(
      [{ seller: character.id, item: expect.any(Object), price: 1000 }],
      { session },
    );
    const removeCall = persistSpy.mock.calls.find(([query]: any[]) => query?.$pull);
    expect(removeCall?.[1]).toEqual({ session, filter: { items: itemID } as any });
    expect(character.inventory.items).toHaveLength(0);
    expect(result).toEqual(createdObject as any);
  });

  it('восстанавливает инвентарь и отклоняет создание лота при ошибке транзакции', async () => {
    const { character, itemID } = await setup();
    const transactionSpy = mockTransaction();
    spyOn(MarketItemModel, 'create').mockRejectedValue(new Error('db down'));
    spyOn(console, 'error').mockImplementation(() => {});

    await expect(MarketItemService.createMarketItem(character, itemID, 1000)).rejects.toThrow(
      'Не удалось создать лот',
    );

    expect(transactionSpy).toHaveBeenCalledTimes(1);
    expect(character.inventory.items).toHaveLength(1);
    expect(character.inventory.items[0].id).toBe(itemID);
  });

  it('восстанавливает инвентарь и экипировку при ошибке транзакции', async () => {
    const char = await TestUtils.createCharacter({ weapon: {} });
    const character = await CharacterService.getCharacterById(char.id);
    const equippedItem = character.inventory.items[0];
    const loot = createLoot();
    await character.inventory.addItem(loot as any);

    const transactionSpy = mockTransaction();
    spyOn(MarketItemModel, 'create').mockImplementation(async () => {
      character.charObj.equipment.clear();
      throw new Error('db down');
    });
    spyOn(console, 'error').mockImplementation(() => {});

    await expect(
      MarketItemService.createMarketItem(character, loot._id.toString(), 1000),
    ).rejects.toThrow('Не удалось создать лот');

    expect(transactionSpy).toHaveBeenCalledTimes(1);
    expect(character.inventory.items).toHaveLength(2);
    expect(character.inventory.items.some((item) => item._id.equals(loot._id))).toBe(true);
    expect(character.inventory.equipment.size).toBe(1);
    expect(character.inventory.equipment.get(ItemWear.MainHand)?._id.equals(equippedItem._id)).toBe(
      true,
    );
  });

  it('пересчитывает характеристики экипировки после отката транзакции', async () => {
    const char = await TestUtils.createCharacter({
      weapon: { attributes: { str: 5, dex: 0, int: 0, wis: 0, con: 0 } },
    });
    const character = await CharacterService.getCharacterById(char.id);
    const equippedItem = character.inventory.items[0];
    expect(character.inventory.attributes.str).toBe(5);
    const loot = createLoot();
    await character.inventory.addItem(loot as any);

    mockTransaction();
    spyOn(MarketItemModel, 'create').mockImplementation(async () => {
      character.charObj.equipment.clear();
      character.inventory.updateHarkFromItems();
      throw new Error('db down');
    });
    spyOn(console, 'error').mockImplementation(() => {});

    await expect(
      MarketItemService.createMarketItem(character, loot._id.toString(), 1000),
    ).rejects.toThrow('Не удалось создать лот');

    expect(character.inventory.equipment.get(ItemWear.MainHand)?._id.equals(equippedItem._id)).toBe(
      true,
    );
    expect(character.inventory.attributes.str).toBe(5);
  });

  it('пробрасывает ValidationError из транзакции и восстанавливает инвентарь', async () => {
    const { character, itemID } = await setup();
    const transactionSpy = mockTransaction();
    spyOn(character, 'persistUpdate').mockResolvedValue(null);
    spyOn(console, 'error').mockImplementation(() => {});

    await expect(MarketItemService.createMarketItem(character, itemID, 1000)).rejects.toThrow(
      'Предмет не найден',
    );

    expect(transactionSpy).toHaveBeenCalledTimes(1);
    expect(character.inventory.items).toHaveLength(1);
    expect(character.inventory.items[0].id).toBe(itemID);
  });
});

describe('MarketItemService.removeMarketItem', () => {
  afterEach(() => {
    mock.restore();
  });

  const setup = async () => {
    const char = await TestUtils.createCharacter();
    const character = await CharacterService.getCharacterById(char.id);
    const loot = createLoot();
    const marketItem = {
      _id: new Types.ObjectId(),
      sold: false,
      price: 1000,
      seller: { _id: char._id },
      item: { toObject: () => loot },
    };

    return { char, character, loot, marketItem };
  };

  it('удаляет лот и возвращает предмет в инвентарь в одной транзакции', async () => {
    const { character, loot, marketItem } = await setup();
    mockFindById(marketItem);
    const deleteSpy = spyOn(MarketItemModel, 'findOneAndDelete').mockResolvedValue(
      marketItem as any,
    );
    const transactionSpy = mockTransaction();
    const persistSpy = TestUtils.mockPersistence(character);

    await MarketItemService.removeMarketItem(character, marketItem._id.toString());

    expect(transactionSpy).toHaveBeenCalledTimes(1);
    expect(deleteSpy).toHaveBeenCalledWith({ _id: marketItem._id, sold: false }, { session });
    const addCall = persistSpy.mock.calls.find(([query]: any[]) => query?.$push);
    expect(addCall?.[1]).toEqual({ session });
    expect(character.inventory.items).toHaveLength(1);
    expect(character.inventory.items[0].toString()).toBe(loot._id.toString());
  });

  it('восстанавливает инвентарь и отклоняет отмену, если лот уже продан', async () => {
    const { character, marketItem } = await setup();
    mockFindById(marketItem);
    spyOn(MarketItemModel, 'findOneAndDelete').mockResolvedValue(null as any);
    const transactionSpy = mockTransaction();

    await expect(
      MarketItemService.removeMarketItem(character, marketItem._id.toString()),
    ).rejects.toThrow('Лот уже продан');

    expect(transactionSpy).toHaveBeenCalledTimes(1);
    expect(character.inventory.items).toHaveLength(0);
  });

  it('восстанавливает инвентарь, экипировку и характеристики при ошибке транзакции', async () => {
    const char = await TestUtils.createCharacter({
      weapon: { attributes: { str: 5, dex: 0, int: 0, wis: 0, con: 0 } },
    });
    const character = await CharacterService.getCharacterById(char.id);
    const equippedItem = character.inventory.items[0];
    expect(character.inventory.attributes.str).toBe(5);
    const loot = createLoot();
    const marketItem = {
      _id: new Types.ObjectId(),
      sold: false,
      price: 1000,
      seller: { _id: char._id },
      item: { toObject: () => loot },
    };
    mockFindById(marketItem);

    const transactionSpy = mockTransaction();
    spyOn(MarketItemModel, 'findOneAndDelete').mockImplementation((async () => {
      character.charObj.items = [];
      character.charObj.equipment.clear();
      character.inventory.updateHarkFromItems();
      throw new Error('db down');
    }) as never);
    spyOn(console, 'error').mockImplementation(() => {});

    await expect(
      MarketItemService.removeMarketItem(character, marketItem._id.toString()),
    ).rejects.toThrow('Не удалось отменить лот');

    expect(transactionSpy).toHaveBeenCalledTimes(1);
    expect(character.inventory.items).toHaveLength(1);
    expect(character.inventory.items[0]._id.equals(equippedItem._id)).toBe(true);
    expect(character.inventory.equipment.size).toBe(1);
    expect(character.inventory.equipment.get(ItemWear.MainHand)?._id.equals(equippedItem._id)).toBe(
      true,
    );
    expect(character.inventory.attributes.str).toBe(5);
  });
});
