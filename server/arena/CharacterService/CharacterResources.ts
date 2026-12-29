import { entries, type ItemComponent } from '@fwo/shared';
import type { ClientSession, QueryFilter, UpdateQuery } from 'mongoose';
import type { CharacterService } from '@/arena/CharacterService/CharacterService';
import { calculateLvl } from '@/arena/CharacterService/utils/calculateLvl';
import ValidationError from '@/arena/errors/ValidationError';
import type { Char } from '@/models/character';
import { withCharacterLock } from '@/utils/keyedLock';

export interface Resources {
  exp: number;
  gold: number;
  components: Partial<Record<ItemComponent, number>>;
  free: number;
  bonus: number;
  vigor: number;
}

export interface CharacterResourcesState {
  gold: number;
  exp: number;
  bonus: number;
  free: number;
  vigor: { energy: number; lastResetDate: Date } | undefined;
  components: Map<ItemComponent, number>;
}

export class CharacterResources {
  private character: CharacterService;
  private charObj: Char;

  constructor(character: CharacterService) {
    this.character = character;
    this.charObj = character.charObj;
  }

  get gold() {
    return this.charObj.gold;
  }

  get components() {
    return this.charObj.components;
  }

  get exp() {
    return this.charObj.exp;
  }

  get bonus() {
    return this.charObj.bonus;
  }

  get free() {
    return this.charObj.free;
  }

  get vigor() {
    this.checkVigorReset();
    return this.charObj.vigor;
  }

  private checkVigorReset() {
    if (!this.charObj.vigor) {
      this.charObj.vigor = { energy: 100, lastResetDate: new Date() };
      return;
    }
    const last = new Date(this.charObj.vigor.lastResetDate);
    const now = new Date();
    const isSameDay =
      last.getUTCFullYear() === now.getUTCFullYear() &&
      last.getUTCMonth() === now.getUTCMonth() &&
      last.getUTCDate() === now.getUTCDate();

    if (!isSameDay) {
      this.charObj.vigor.energy = 100;
      this.charObj.vigor.lastResetDate = now;
    }
  }

  private addExp(value: number): {
    leveledUp: boolean;
    oldLvl: number;
    newLvl: number;
    freeAdded: number;
  } {
    const oldLvl = this.character.lvl;

    this.addBonus(Math.round(value / 100));
    this.charObj.exp += value;

    const newLvl = this.character.lvl;
    const lvlDifference = newLvl - oldLvl;
    const freeAdded = Math.round(lvlDifference) * 10;

    if (lvlDifference > 0) {
      this.addFree(freeAdded);
    }

    return {
      leveledUp: lvlDifference > 0,
      oldLvl,
      newLvl,
      freeAdded,
    };
  }

  private static normalizeComponents(
    components: Partial<Record<ItemComponent, number>> | ReadonlyMap<string, number>,
  ): Partial<Record<ItemComponent, number>> {
    // Mongoose Map хранит служебные ключи вида `$__deferred` как обычные свойства,
    // поэтому итерируем через entries() и отбрасываем их.
    const source =
      components instanceof Map ? [...components.entries()] : Object.entries(components);

    return Object.fromEntries(
      source.filter(([key, value]) => typeof key === 'string' && !key.startsWith('$') && value),
    );
  }

  private addComponents(
    components: Partial<Record<ItemComponent, number>> | ReadonlyMap<string, number>,
  ) {
    entries(CharacterResources.normalizeComponents(components)).forEach(([key, value]) => {
      const oldValue = this.charObj.components.getOrInsert(key, 0);
      this.charObj.components.set(key, oldValue + (value ?? 0));
    });
  }

  private addGold(gold: number) {
    this.charObj.gold += gold;
  }

  private addFree(free: number) {
    this.charObj.free += free;
  }

  private addBonus(bonus: number) {
    this.charObj.bonus += bonus;
  }

  /**
   * Снимок ресурсов в кэше для отката при ошибке составной операции
   * (например, покупки лота на рынке). Не пишет в БД.
   */
  snapshot(): CharacterResourcesState {
    return {
      gold: this.charObj.gold,
      exp: this.charObj.exp,
      bonus: this.charObj.bonus,
      free: this.charObj.free,
      vigor: this.charObj.vigor ? { ...this.charObj.vigor } : undefined,
      components: new Map(this.charObj.components),
    };
  }

  /** Восстанавливает ресурсы из снимка. Не пишет в БД — вызывающий сам решает, когда сохранять. */
  restore(snapshot: CharacterResourcesState) {
    this.charObj.gold = snapshot.gold;
    this.charObj.exp = snapshot.exp;
    this.charObj.bonus = snapshot.bonus;
    this.charObj.free = snapshot.free;
    this.charObj.vigor = snapshot.vigor
      ? { ...snapshot.vigor }
      : (undefined as unknown as Char['vigor']);
    this.charObj.components = new Map(snapshot.components);
  }

  /**
   * Рассчитывает изменения ресурсов от награды (включая бонус и free за новый уровень),
   * не меняя кэш. Нужна для атомарного начисления награды в БД.
   */
  getRewardDelta({
    gold = 0,
    exp = 0,
    free = 0,
    bonus = 0,
    components,
  }: Partial<Resources> & {
    components?: Partial<Record<ItemComponent, number>> | ReadonlyMap<string, number>;
  }) {
    const lvlDiff = calculateLvl(this.charObj.exp + exp) - this.character.lvl;

    return {
      gold,
      exp,
      free: free + (lvlDiff > 0 ? Math.round(lvlDiff) * 10 : 0),
      bonus: bonus + (exp ? Math.round(exp / 100) : 0),
      components: CharacterResources.normalizeComponents(components ?? {}),
    };
  }

  /**
   * Применяет награду к кэшу без сохранения в БД: используется, когда награда
   * уже записана атомарным апдейтом, чтобы не начислить её повторно при ретрае.
   */
  applyRewardToCache({
    gold,
    exp,
    components,
  }: Partial<Resources> & {
    components?: Partial<Record<ItemComponent, number>> | ReadonlyMap<string, number>;
  }) {
    if (components) {
      this.addComponents(components);
    }
    if (gold) {
      this.addGold(gold);
    }
    if (exp) {
      this.addExp(exp);
    }
  }

  /**
   * Собирает `$inc`/`$set` для начисления ресурсов без записи в БД.
   * Используется как в `addResources`, так и в составных атомарных апдейтах
   * (например, завершение леса).
   */
  buildAddResourcesUpdate({ components, gold, exp, free, bonus, vigor }: Partial<Resources>) {
    let levelUpInfo:
      | { leveledUp: boolean; oldLvl: number; newLvl: number; freeAdded: number }
      | undefined;

    const inc: Record<string, number> = {};
    let set: Record<string, unknown> | undefined;

    if (gold) {
      inc.gold = gold;
    }

    let freeAdded = 0;
    let bonusFromExp = 0;
    if (exp) {
      const oldLvl = this.character.lvl;
      const newLvl = calculateLvl(this.charObj.exp + exp);
      const lvlDifference = newLvl - oldLvl;
      freeAdded = lvlDifference > 0 ? Math.round(lvlDifference) * 10 : 0;
      bonusFromExp = Math.round(exp / 100);

      levelUpInfo = {
        leveledUp: lvlDifference > 0,
        oldLvl,
        newLvl,
        freeAdded,
      };

      inc.exp = exp;
    }

    const bonusDelta = (bonus ?? 0) + bonusFromExp;
    if (bonusDelta) {
      inc.bonus = bonusDelta;
    }

    const freeDelta = (free ?? 0) + freeAdded;
    if (freeDelta) {
      inc.free = freeDelta;
    }

    if (components) {
      entries(CharacterResources.normalizeComponents(components)).forEach(([key, value]) => {
        if (value) {
          inc[`components.${key}`] = value;
        }
      });
    }

    if (vigor) {
      const now = new Date();
      const last = this.charObj.vigor?.lastResetDate
        ? new Date(this.charObj.vigor.lastResetDate)
        : undefined;
      const isSameDay =
        !!this.charObj.vigor &&
        !!last &&
        last.getUTCFullYear() === now.getUTCFullYear() &&
        last.getUTCMonth() === now.getUTCMonth() &&
        last.getUTCDate() === now.getUTCDate();
      const baseEnergy = isSameDay && this.charObj.vigor ? this.charObj.vigor.energy : 100;
      const newEnergy = Math.max(0, baseEnergy + vigor);
      set = { vigor: { energy: newEnergy, lastResetDate: now } };
    }

    const query: { $inc?: Record<string, number>; $set?: Record<string, unknown> } = {};
    if (Object.keys(inc).length) {
      query.$inc = inc;
    }
    if (set) {
      query.$set = set;
    }

    return { query, levelUpInfo };
  }

  async addResources(params: Partial<Resources>, session?: ClientSession) {
    return withCharacterLock(this.character.id, async () => {
      const { query, levelUpInfo } = this.buildAddResourcesUpdate(params);

      if (!query.$inc && !query.$set) {
        return levelUpInfo;
      }

      await this.character.persistUpdate(query as UpdateQuery<Char>, { session });

      return levelUpInfo;
    });
  }

  /** @throws {ValidationError} */
  async takeResources(
    { components, gold, free, bonus }: Partial<Resources>,
    session?: ClientSession,
  ) {
    await withCharacterLock(this.character.id, async () => {
      const normalizedComponents = components
        ? CharacterResources.normalizeComponents(components)
        : undefined;
      this.validateResources({
        components: normalizedComponents,
        gold,
        free,
        bonus,
      });

      const inc: Record<string, number> = {};
      const filter: Record<string, unknown> = {};

      if (gold) {
        inc.gold = -gold;
        filter.gold = { $gte: gold };
      }

      if (free) {
        inc.free = -free;
        filter.free = { $gte: free };
      }

      if (bonus) {
        inc.bonus = -bonus;
        filter.bonus = { $gte: bonus };
      }

      if (normalizedComponents) {
        entries(normalizedComponents).forEach(([key, value]) => {
          if (value) {
            inc[`components.${key}`] = -value;
            filter[`components.${key}`] = { $gte: value };
          }
        });
      }

      if (!Object.keys(inc).length) {
        return;
      }

      const updated = await this.character.persistUpdate({ $inc: inc } as UpdateQuery<Char>, {
        filter: filter as QueryFilter<Char>,
        session,
      });
      if (!updated) {
        throw new ValidationError('Недостаточно ресурсов');
      }
    });
  }

  /** @throws {ValidationError} */
  private validateBonus(bonus: number) {
    if (this.bonus < bonus) {
      throw new ValidationError('Недостаточно очков');
    }
  }

  /** @throws {ValidationError} */
  private validateFree(free: number) {
    if (this.free < free) {
      throw new ValidationError('Недостаточно очков');
    }
  }

  /** @throws {ValidationError} */
  private validateGold(gold: number) {
    if (this.gold < gold) {
      throw new ValidationError('Недостаточно золота');
    }
  }

  /** @throws {ValidationError} */
  private validateComponents(components: Partial<Record<ItemComponent, number>>) {
    entries(components).forEach(([key, value]) => {
      if ((this.components.get(key) ?? 0) < (value ?? 0)) {
        throw new ValidationError('Недостаточно компонентов');
      }
    });
  }

  /** @throws {ValidationError} */
  validateResources({ gold, components, bonus, free }: Partial<Resources>) {
    if (components) {
      this.validateComponents(components);
    }

    if (gold) {
      this.validateGold(gold);
    }

    if (bonus) {
      this.validateBonus(bonus);
    }

    if (free) {
      this.validateFree(free);
    }
  }
}
