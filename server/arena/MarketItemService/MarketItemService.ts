import mongoose, { type Document } from 'mongoose';
import { CharacterService } from '@/arena/CharacterService';
import ValidationError from '@/arena/errors/ValidationError';
import type { Char } from '@/models/character';
import type { Item } from '@/models/item';
import { type MarketItem, MarketItemModel } from '@/models/market-item';
import { characterLockKey, keyedLock, withCharacterLock } from '@/utils/keyedLock';
import { populatedDocGuard } from '@/utils/populatedDocGuard';

export class MarketItemService {
  static async getMarketItems() {
    const marketItems = await MarketItemModel.find({ sold: false })
      .sort({ createdAt: -1 })
      .populate<{ item: Item }>('item')
      .populate<{ seller: Char }>({ path: 'seller', populate: { path: 'clan' } });

    return marketItems.map((marketItem) => this.toObject(marketItem));
  }

  static toObject(marketItem: MarketItem) {
    if (!populatedDocGuard(marketItem.item) || !populatedDocGuard(marketItem.seller)) {
      console.error('marketItem is not populated', marketItem);
      throw new ValidationError('Лот не найден');
    }

    return {
      id: marketItem.id,
      seller: CharacterService.toPublicObject(marketItem.seller),
      item: marketItem.item,
      price: marketItem.price,
      createdAt: marketItem.createdAt,
    };
  }

  static async createMarketItem(character: CharacterService, itemID: string, price: number) {
    return withCharacterLock(character.id, async () => {
      const item = character.inventory.getItem(itemID);
      if (!item) {
        throw new ValidationError('Предмет не найден');
      }

      if (price < item.price * 0.25) {
        throw new ValidationError('Цена слишком низкая');
      }

      if (price > item.price * 2) {
        throw new ValidationError('Цена слишком высокая');
      }

      const itemsSnapshot = [...character.charObj.items];
      const equipmentSnapshot = new Map(character.charObj.equipment);
      try {
        const created = await mongoose.connection.transaction(async (session) => {
          // Драйвер может повторить колбэк при временной ошибке — перед попыткой
          // возвращаем кэш инвентаря и экипировки к снимку, чтобы не применить изменения дважды.
          character.charObj.items = [...itemsSnapshot];
          character.charObj.equipment = new Map(equipmentSnapshot);
          character.inventory.updateHarkFromItems();
          await character.inventory.removeItem(itemID, session);
          const [marketItem] = await MarketItemModel.create(
            [{ seller: character.id, item, price }],
            { session },
          );
          return marketItem;
        });

        return created.toObject();
      } catch (e) {
        // Транзакция откатила изменения в БД — синхронизируем кэш со снимком.
        character.charObj.items = [...itemsSnapshot];
        character.charObj.equipment = new Map(equipmentSnapshot);
        character.inventory.updateHarkFromItems();
        if (e instanceof ValidationError) {
          throw e;
        }
        console.error(e);
        throw new ValidationError('Не удалось создать лот');
      }
    });
  }

  static async removeMarketItem(character: CharacterService, marketItemID: string) {
    return withCharacterLock(character.id, async () => {
      const marketItem = await MarketItemModel.findById(marketItemID)
        .populate<{ item: Document<Item> }>('item')
        .populate<{ seller: Char }>('seller');

      if (!marketItem) {
        throw new ValidationError('Лот не найден');
      }
      if (marketItem.sold) {
        throw new ValidationError('Лот уже продан');
      }
      if (!marketItem.seller._id.equals(character.id)) {
        throw new ValidationError('Вы не можете отменить чужой лот');
      }

      const itemsSnapshot = [...character.charObj.items];
      const equipmentSnapshot = new Map(character.charObj.equipment);
      try {
        await mongoose.connection.transaction(async (session) => {
          // Драйвер может повторить колбэк при временной ошибке — перед попыткой
          // возвращаем кэш инвентаря и экипировки к снимку, чтобы не применить изменения дважды.
          character.charObj.items = [...itemsSnapshot];
          character.charObj.equipment = new Map(equipmentSnapshot);
          character.inventory.updateHarkFromItems();
          const deleted = await MarketItemModel.findOneAndDelete(
            { _id: marketItem._id, sold: false },
            { session },
          );
          if (!deleted) {
            throw new ValidationError('Лот уже продан');
          }
          await character.inventory.addItem(marketItem.item.toObject(), session);
        });
      } catch (e) {
        // Транзакция откатила изменения в БД — синхронизируем кэш со снимком.
        character.charObj.items = [...itemsSnapshot];
        character.charObj.equipment = new Map(equipmentSnapshot);
        character.inventory.updateHarkFromItems();
        if (e instanceof ValidationError) {
          throw e;
        }
        console.error(e);
        throw new ValidationError('Не удалось отменить лот');
      }
    });
  }

  static async buyMarketItem(character: CharacterService, marketItemID: string) {
    const marketItem = await MarketItemModel.findById(marketItemID)
      .populate<{ item: Document<Item> }>('item')
      .populate<{ seller: Char }>('seller');
    if (!marketItem) {
      throw new ValidationError('Лот не найден');
    }
    if (marketItem.sold) {
      throw new ValidationError('Лот уже продан');
    }
    if (marketItem.seller._id.equals(character.id)) {
      throw new ValidationError('Вы не можете купить свой собственный лот');
    }

    const sellerId = marketItem.seller._id.toString();
    const item = marketItem.item.toObject();
    const sellerReward = Math.round(marketItem.price * 0.8);

    await keyedLock.run([characterLockKey(character.id), characterLockKey(sellerId)], async () => {
      character.resources.validateResources({ gold: marketItem.price });

      const seller = await CharacterService.getCharacterById(sellerId);
      const buyerResources = character.resources.snapshot();
      const buyerItems = [...character.inventory.items];
      const sellerResources = seller.resources.snapshot();

      try {
        await mongoose.connection.transaction(async (session) => {
          // Драйвер может повторить колбэк при временной ошибке — перед попыткой
          // возвращаем кэш персонажей к снимкам, чтобы не применить изменения дважды.
          character.resources.restore(buyerResources);
          character.charObj.items = [...buyerItems];
          character.inventory.updateHarkFromItems();
          seller.resources.restore(sellerResources);

          const result = await MarketItemModel.updateOne(
            { _id: marketItem._id, sold: false },
            { $set: { sold: true } },
            { session },
          );
          if (result.modifiedCount === 0) {
            throw new ValidationError('Лот больше не существует');
          }

          await character.resources.takeResources({ gold: marketItem.price }, session);
          await character.inventory.addItem(item, session);
          await seller.resources.addResources({ gold: sellerReward }, session);
        });
      } catch (e) {
        // Транзакция откатила изменения в БД — синхронизируем кэш со снимками.
        character.resources.restore(buyerResources);
        character.charObj.items = [...buyerItems];
        character.inventory.updateHarkFromItems();
        seller.resources.restore(sellerResources);

        if (e instanceof ValidationError) {
          throw e;
        }
        console.error(e);
        throw new ValidationError('Произошла ошибка при покупке лота');
      }
    });
  }
}
