import { entries, type ItemComponent } from '@fwo/shared';
import type { CharacterService } from '@/arena/CharacterService/CharacterService';
import { withCharacterLock } from '@/utils/keyedLock';
import ValidationError from '@/arena/errors/ValidationError';
import type { Char } from '@/models/character';

export interface Resources {
  exp: number;
  gold: number;
  components: Partial<Record<ItemComponent, number>>;
  free: number;
  bonus: number;
  vigor: number;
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

    this.charObj.bonus += Math.round(value / 100);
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

  private addComponents(components: Partial<Record<ItemComponent, number>>) {
    entries(components).forEach(([key, value]) => {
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

  async addResources({ components, gold, exp, free, bonus, vigor }: Partial<Resources>) {
    return withCharacterLock(this.character.id, async () => {
      let levelUpInfo:
        | { leveledUp: boolean; oldLvl: number; newLvl: number; freeAdded: number }
        | undefined;

      if (vigor) {
        this.checkVigorReset();
        this.charObj.vigor.energy = Math.max(0, this.charObj.vigor.energy + vigor);
        this.charObj.vigor.lastResetDate = new Date();
      }

      if (components) {
        this.addComponents(components);
      }

      if (gold) {
        this.addGold(gold);
      }

      if (exp) {
        levelUpInfo = this.addExp(exp);
      }

      if (free) {
        this.addFree(free);
      }

      if (bonus) {
        this.addBonus(bonus);
      }

      await this.character.saveToDb();

      return levelUpInfo;
    });
  }

  /** @throws {ValidationError} */
  async takeResources({ components, gold, free, bonus }: Partial<Resources>) {
    await withCharacterLock(this.character.id, async () => {
      this.validateResources({ components, gold, free, bonus });

      if (components) {
        this.charObj.components.forEach((value, key) => {
          if (components[key]) {
            this.charObj.components.set(key, value - components[key]);
          }
        });
      }

      if (gold) {
        this.charObj.gold -= gold;
      }

      if (free) {
        this.charObj.free -= free;
      }

      if (bonus) {
        this.charObj.bonus -= bonus;
      }

      await this.character.saveToDb();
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
