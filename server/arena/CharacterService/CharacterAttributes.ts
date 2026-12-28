import { calculateDynamicAttributes } from '@fwo/shared';
import { sum } from 'es-toolkit';
import { every } from 'es-toolkit/compat';
import type { QueryFilter, UpdateQuery } from 'mongoose';
import type { CharacterService } from '@/arena/CharacterService';
import ValidationError from '@/arena/errors/ValidationError';
import type { HarksLvl } from '@/data/harks';
import { profsData } from '@/data/profs';
import type { Char } from '@/models/character';
import { assignWithSum } from '@/utils/assignWithSum';
import { withCharacterLock } from '@/utils/keyedLock';

/**
 * Класс описывающий персонажа внутри игры
 */
export class CharacterAttributes {
  private character: CharacterService;
  private charObj: Char;

  constructor(character: CharacterService) {
    this.character = character;
    this.charObj = character.charObj;
  }

  // Базовые harks без учёта надетых вещей
  get attributes() {
    return structuredClone(this.charObj.harks);
  }

  // Суммарный объект характеристик + вещей.
  getDynamicAttributes(attributes = this.attributes) {
    const inventoryAttributes = this.character.inventory.attributes;
    assignWithSum(attributes, inventoryAttributes);

    const dynamicHarks = calculateDynamicAttributes({
      class: this.charObj.prof,
      attributes,
      lvl: this.character.lvl,
    });

    assignWithSum(dynamicHarks, this.character.inventory.harksFromItems);
    return dynamicHarks;
  }

  async increaseAttributes(harks: HarksLvl) {
    await withCharacterLock(this.character.id, async () => {
      const isValid = every(harks, (value, key) => value >= this.charObj.harks[key]);
      if (!isValid) {
        throw new ValidationError('Аттрибут не может быть уменьшен');
      }

      const free = sum(Object.values(harks)) - sum(Object.values(this.charObj.harks));
      const query: Record<string, unknown> = { $set: { harks } };
      if (free) {
        query.$inc = { free: -free };
      }

      const updated = await this.character.persistUpdate(
        query as UpdateQuery<Char>,
        free > 0 ? { filter: { free: { $gte: free } } as QueryFilter<Char> } : {},
      );
      if (!updated) {
        throw new ValidationError('Недостаточно очков');
      }
    });
  }

  async resetAttributes() {
    await withCharacterLock(this.character.id, async () => {
      const defaultAttributes = profsData[this.character.class].hark;
      const free = sum(Object.values(this.charObj.harks)) - sum(Object.values(defaultAttributes));
      const query: Record<string, unknown> = { $set: { harks: defaultAttributes } };
      if (free) {
        query.$inc = { free };
      }

      await this.character.persistUpdate(query as UpdateQuery<Char>);
    });
  }
}
