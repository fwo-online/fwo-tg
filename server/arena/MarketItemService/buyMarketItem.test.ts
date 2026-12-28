import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test';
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

describe('MarketItemService.buyMarketItem', () => {
  afterEach(() => {
    mock.restore();
  });

  const setup = async () => {
    const sellerChar = await TestUtils.createCharacter({ gold: 0 });
    const buyerChar = await TestUtils.createCharacter({ gold: 1000 });
    const seller = await CharacterService.getCharacterById(sellerChar.id);
    const buyer = await CharacterService.getCharacterById(buyerChar.id);
    const loot = createLoot();
    const marketItem = {
      _id: new Types.ObjectId(),
      sold: false,
      price: 1000,
      seller: { _id: sellerChar._id },
      item: { toObject: () => loot },
    };

    return { seller, buyer, marketItem };
  };

  it('переводит золото продавцу и предмет покупателю в транзакции', async () => {
    const { seller, buyer, marketItem } = await setup();
    mockFindById(marketItem);
    const transactionSpy = mockTransaction();
    const updateSpy = spyOn(MarketItemModel, 'updateOne').mockResolvedValue({
      modifiedCount: 1,
    } as any);

    await MarketItemService.buyMarketItem(buyer, marketItem._id.toString());

    expect(transactionSpy).toHaveBeenCalledTimes(1);
    expect(updateSpy).toHaveBeenCalledWith(
      { _id: marketItem._id, sold: false },
      { $set: { sold: true } },
      { session },
    );
    expect(buyer.resources.gold).toBe(0);
    expect(buyer.inventory.items).toHaveLength(1);
    expect(seller.resources.gold).toBe(800);
  });

  it('возвращает кэш к снимкам, если транзакция упала', async () => {
    const { seller, buyer, marketItem } = await setup();
    mockFindById(marketItem);
    mockTransaction();
    const updateSpy = spyOn(MarketItemModel, 'updateOne').mockResolvedValue({
      modifiedCount: 1,
    } as any);
    spyOn(seller.resources, 'addResources').mockRejectedValue(new Error('db down'));
    spyOn(console, 'error').mockImplementation(() => {});

    await expect(MarketItemService.buyMarketItem(buyer, marketItem._id.toString())).rejects.toThrow(
      'Произошла ошибка при покупке лота',
    );

    expect(buyer.resources.gold).toBe(1000);
    expect(buyer.inventory.items).toHaveLength(0);
    expect(seller.resources.gold).toBe(0);
    expect(updateSpy).toHaveBeenCalledTimes(1);
  });

  it('не применяет изменения дважды при ретрае транзакции драйвером', async () => {
    const { seller, buyer, marketItem } = await setup();
    mockFindById(marketItem);
    const updateSpy = spyOn(MarketItemModel, 'updateOne').mockResolvedValue({
      modifiedCount: 1,
    } as any);
    const originalAddResources = seller.resources.addResources.bind(seller.resources);
    let addAttempts = 0;

    spyOn(seller.resources, 'addResources').mockImplementation(async (...args) => {
      addAttempts++;
      const result = await originalAddResources(...args);
      if (addAttempts === 1) {
        throw new Error('transient');
      }
      return result;
    });
    spyOn(mongoose.connection, 'transaction').mockImplementation(async (fn: any) => {
      try {
        return await fn(session);
      } catch {
        // Имитируем ретрай колбэка драйвером при TransientTransactionError.
        return await fn(session);
      }
    });

    await MarketItemService.buyMarketItem(buyer, marketItem._id.toString());

    expect(updateSpy).toHaveBeenCalledTimes(2);
    expect(addAttempts).toBe(2);
    expect(buyer.resources.gold).toBe(0);
    expect(buyer.inventory.items).toHaveLength(1);
    expect(seller.resources.gold).toBe(800);
  });
});
