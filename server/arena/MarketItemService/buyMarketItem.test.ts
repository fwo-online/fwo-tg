import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test';
import { Types } from 'mongoose';
import { CharacterService } from '@/arena/CharacterService';
import { MarketItemModel } from '@/models/market-item';
import TestUtils from '@/utils/testUtils';
import { MarketItemService } from './MarketItemService';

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

describe('MarketItemService.buyMarketItem', () => {
  afterEach(() => {
    mock.restore();
  });

  it('переводит золото продавцу и предмет покупателю', async () => {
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

    mockFindById(marketItem);
    const updateSpy = spyOn(MarketItemModel, 'updateOne').mockResolvedValue({
      modifiedCount: 1,
    } as any);

    await MarketItemService.buyMarketItem(buyer, marketItem._id.toString());

    expect(updateSpy).toHaveBeenCalledTimes(1);
    expect(buyer.resources.gold).toBe(0);
    expect(buyer.inventory.items).toHaveLength(1);
    expect(seller.resources.gold).toBe(800);
  });

  it('откатывает покупку и снова открывает лот, если начисление продавцу упало', async () => {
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

    mockFindById(marketItem);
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
    expect(updateSpy).toHaveBeenCalledTimes(2);
    expect(updateSpy).toHaveBeenLastCalledWith(
      { _id: marketItem._id, sold: true },
      { $set: { sold: false } },
    );
  });

  it('оставляет лот проданным, если откат не удался', async () => {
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

    mockFindById(marketItem);
    const updateSpy = spyOn(MarketItemModel, 'updateOne').mockResolvedValue({
      modifiedCount: 1,
    } as any);
    spyOn(seller.resources, 'addResources').mockRejectedValue(new Error('db down'));
    spyOn(buyer, 'saveToDb').mockRejectedValue(new Error('rollback failed'));
    spyOn(console, 'error').mockImplementation(() => {});

    await expect(MarketItemService.buyMarketItem(buyer, marketItem._id.toString())).rejects.toThrow(
      'Произошла ошибка при покупке лота',
    );

    expect(buyer.resources.gold).toBe(1000);
    expect(buyer.inventory.items).toHaveLength(0);
    expect(updateSpy).toHaveBeenCalledTimes(1);
  });
});
