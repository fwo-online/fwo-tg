import { CharacterService } from '@/arena/CharacterService';
import ValidationError from '@/arena/errors/ValidationError';
import type { Char } from '@/models/character';
import type { Item } from '@/models/item';
import { type MarketItem, MarketItemModel } from '@/models/market-item';
import { characterLockKey, keyedLock, withCharacterLock } from '@/utils/keyedLock';
import { populatedDocGuard } from '@/utils/populatedDocGuard';
import type { Document } from 'mongoose';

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

      let removedItem: Item | undefined;
      try {
        removedItem = await character.inventory.removeItem(itemID);
        /**
         * @todo было бы здорово такие места в транзации делать
         */
        const marketItem = await MarketItemModel.create({
          seller: character.id,
          item,
          price,
        });

        return marketItem.toObject();
      } catch (e) {
        if (removedItem) {
          try {
            await character.inventory.addItem(removedItem);
          } catch (restoreError) {
            console.error('Failed to restore item after market creation error:', restoreError);
          }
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

      try {
        const deleted = await MarketItemModel.findOneAndDelete({
          _id: marketItem._id,
          sold: false,
        });
        if (!deleted) {
          throw new ValidationError('Лот уже продан');
        }
        await character.inventory.addItem(marketItem.item.toObject());
      } catch (e) {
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

    await keyedLock.run([characterLockKey(character.id), characterLockKey(sellerId)], async () => {
      character.resources.validateResources({ gold: marketItem.price });

      let soldMarked = false;
      try {
        const result = await MarketItemModel.updateOne(
          { _id: marketItem._id, sold: false },
          { $set: { sold: true } },
        );
        if (result.modifiedCount === 0) {
          throw new ValidationError('Лот больше не существует');
        }
        soldMarked = true;

        await character.resources.takeResources({ gold: marketItem.price });
        await character.inventory.addItem(marketItem.item.toObject());

        const seller = await CharacterService.getCharacterById(sellerId);
        await seller.resources.addResources({ gold: Math.round(marketItem.price * 0.8) });
      } catch (e) {
        if (soldMarked) {
          await MarketItemModel.updateOne(
            { _id: marketItem._id, sold: true },
            { $set: { sold: false } },
          );
        }
        if (e instanceof ValidationError) {
          throw e;
        }
        console.error(e);
        throw new ValidationError('Произошла ошибка при покупке лота');
      }
    });
  }
}
