import type { ItemSet, Modifiers } from '@fwo/shared';
import { type Attributes, attributesSchema, ItemWear } from '@fwo/shared';
import { every } from 'es-toolkit/compat';
import type { ClientSession, QueryFilter, UpdateQuery } from 'mongoose';
import { array, parse } from 'valibot';
import arena from '@/arena';
import { ActionService } from '@/arena/ActionService';
import type { CharacterService } from '@/arena/CharacterService/CharacterService';
import ValidationError from '@/arena/errors/ValidationError';
import { ItemService } from '@/arena/ItemService';
import type { Char } from '@/models/character';
import type { Item } from '@/models/item';
import { assignWithSum } from '@/utils/assignWithSum';
import { withCharacterLock } from '@/utils/keyedLock';

export class CharacterInventory {
  harksFromItems: Attributes;
  charObj: Char;

  constructor(private character: CharacterService) {
    this.character = character;
    this.charObj = character.charObj;

    this.harksFromItems = this.updateHarkFromItems();
  }

  get items() {
    return this.charObj.items;
  }

  get equipment() {
    return this.charObj.equipment;
  }

  get passiveSkills() {
    return Array.from(this.equipment.values()).reduce<Record<string, number>>((acc, item) => {
      if (item.passive?.unlocked) {
        if (!ActionService.isAction(item.passive.name)) {
          console.debug('CharacterInventory debug:: unknown passive', item.info.name, item.passive);
        }

        acc[item.passive.name] = item.passive.level;
      }

      return acc;
    }, {});
  }

  static getItemsSetsByInventory(inventory: Item[], full = true): ItemSet[] {
    const codes = new Set(inventory.map(({ code }) => code));
    return Object.values(arena.itemsSets).filter(({ items }) => {
      if (full) {
        return items.every((item) => codes.has(item));
      }

      return items.some((item) => codes.has(item));
    });
  }

  static getItemSetsModifiersByInventory(inventory: Item[]): Modifiers[] {
    const itemsSets = CharacterInventory.getItemsSetsByInventory(inventory, false);
    const codes = new Set(inventory.map(({ code }) => code));
    const modifiers: Modifiers[] = [];

    for (const itemSet of itemsSets) {
      const itemsCount = itemSet.items.reduce((sum, item) => (codes.has(item) ? sum + 1 : sum), 0);

      for (const modifier of itemSet.modifiers) {
        if (modifier.itemsRequired <= itemsCount) {
          modifiers.push(modifier);
        }
      }
    }

    return modifiers;
  }

  get attributes() {
    return structuredClone(this.harksFromItems.attributes);
  }

  get modifiers() {
    return CharacterInventory.getItemSetsModifiersByInventory(this.items);
  }

  getItem(itemId: string) {
    return this.items.find((item) => item._id.equals(itemId));
  }

  getEquippedWeapon() {
    const item = this.equipment.get(ItemWear.MainHand) || this.equipment.get(ItemWear.TwoHands);
    if (item) {
      return this.getItem(item._id.toString());
    }
  }

  getEquippedOffHand() {
    const item = this.equipment.get(ItemWear.OffHand);
    if (item) {
      return this.getItem(item._id.toString());
    }
  }

  canEquip(itemToEquip: Item) {
    if (this.equipment.has(itemToEquip.wear)) {
      return false;
    }

    if (itemToEquip.wear === ItemWear.MainHand && this.getEquippedWeapon()) {
      return false;
    }

    if (itemToEquip.wear === ItemWear.TwoHands && this.getEquippedWeapon()) {
      return false;
    }

    if (itemToEquip.wear === ItemWear.TwoHands && this.equipment.has(ItemWear.OffHand)) {
      return false;
    }

    if (itemToEquip.wear === ItemWear.OffHand && this.equipment.has(ItemWear.TwoHands)) {
      return false;
    }

    if (!itemToEquip.class.includes(this.character.class)) {
      return false;
    }

    return true;
  }

  async updateItems(updatedItems: Item[]) {
    const promises = updatedItems.map((updatedItem) => {
      return ItemService.updateItem(updatedItem);
    });

    const items = await Promise.all(promises);

    items.forEach((updatedItem) => {
      this.charObj.items = this.items.map((item) =>
        item._id.equals(updatedItem.id) ? updatedItem : item,
      );
      if (this.isEquipped(updatedItem)) {
        this.charObj.equipment.set(updatedItem.wear, updatedItem);
      }
    });

    this.updateHarkFromItems();
  }

  isEquipped(item: Item) {
    return Array.from(this.equipment.values()).some((equippedItem) =>
      equippedItem._id.equals(item.id),
    );
  }

  async addItem(item: Item, session?: ClientSession) {
    await withCharacterLock(this.character.id, async () => {
      const itemId = item._id ?? item.id;
      await this.character.persistUpdate({ $push: { items: itemId } } as UpdateQuery<Char>, {
        session,
      });
      this.charObj.items.push(item);
    });
  }

  async removeItem(itemId: string, session?: ClientSession) {
    return withCharacterLock(this.character.id, async () => {
      const item = this.getItem(itemId);
      if (!item) {
        throw new ValidationError('Предмет не найден');
      }
      if (this.isEquipped(item)) {
        throw new ValidationError('Нельзя продать надетый предмет');
      }

      const updated = await this.character.persistUpdate(
        { $pull: { items: item._id ?? item.id } } as UpdateQuery<Char>,
        { session, filter: { items: itemId } as QueryFilter<Char> },
      );
      if (!updated) {
        throw new ValidationError('Предмет не найден');
      }
      this.charObj.items = this.charObj.items.filter(({ id }) => item.id !== id);
      this.updateHarkFromItems();

      return item;
    });
  }

  public async equipItem(itemId: string) {
    await withCharacterLock(this.character.id, async () => {
      const item = this.getItem(itemId);
      if (!item) {
        throw new ValidationError('Предмет не найден');
      }

      if (!this.hasRequiredAttributes(item)) {
        throw new ValidationError('Недостаточно характеристик');
      }

      if (!this.canEquip(item)) {
        throw new ValidationError('На этом месте уже надет другой предмет');
      }

      const itemIdValue = item._id ?? item.id;
      await this.character.persistUpdate({
        $set: { [`equipment.${item.wear}`]: itemIdValue },
      } as UpdateQuery<Char>);
      this.equipment.set(item.wear, item);
      this.updateHarkFromItems();
    });
  }

  async unEquipItem(itemId: string, session?: ClientSession) {
    await withCharacterLock(this.character.id, async () => {
      const item = this.getItem(itemId);
      if (!item) {
        throw new ValidationError('Предмет не найден');
      }

      await this.character.persistUpdate(
        {
          $unset: { [`equipment.${item.wear}`]: '' },
        } as UpdateQuery<Char>,
        { session },
      );
      this.equipment.delete(item.wear);
      this.updateHarkFromItems();
    });
  }

  hasRequiredAttributes(item: Item) {
    return every(
      item.requiredAttributes,
      (value, attr) => value <= this.character.attributes.attributes[attr],
    );
  }

  /**
   * Функция пересчитывает все характеристики,
   * которые были получены от надетых вещей в инвентаре персонажа
   */
  updateHarkFromItems() {
    const items = Array.from(this.equipment.values())
      .map((item) => this.getItem(item._id.toString()))
      .filter((item) => !!item);
    const itemAttriributes = parse(array(attributesSchema), items);
    const harksFromItems = itemAttriributes.reduce(assignWithSum, parse(attributesSchema, {}));

    const itemsSets = CharacterInventory.getItemsSetsByInventory(items);
    const itemsSetsAttriributes = parse(array(attributesSchema), itemsSets);
    const harksFromItemsSets = itemsSetsAttriributes.reduce(assignWithSum, harksFromItems);

    this.harksFromItems = harksFromItemsSets;
    return harksFromItems;
  }

  toObject() {
    return {
      items: this.items.map((item) => ({ ...item, id: item.id || item._id.toString() })),
      equipment: Array.from(this.equipment.values()).map((item) => item.id),
    };
  }
}
