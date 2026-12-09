import { OrderType } from '@fwo/shared';
import type { BaseActionContext } from '@/arena/Constuructors/BaseActionContext';
import { CommonMagic } from '@/arena/Constuructors/CommonMagicConstructor';
import type { MagicArgs } from '@/arena/Constuructors/MagicConstructor';
import { LongMagic } from '../Constuructors/LongMagicConstructor';

/**
 * Проклятие
 * Основное описание магии общее требовани есть в конструкторе
 */
const params = Object.freeze<MagicArgs>({
  name: 'curse',
  displayName: 'Проклятие',
  desc: 'Понижает атаку и защиту цели',
  cost: 3,
  baseExp: 8,
  costType: 'mp',
  lvl: 1,
  orderType: OrderType.All,
  aoeType: 'target',
  magType: 'bad',
  chance: [100, 100, 100],
  effect: ['1d4+2', '1d3+3', '1d2+4'],
  profList: ['p'],
  branches: ['inquisition'],
});

class Curse extends CommonMagic {
  run(ctx: BaseActionContext) {
    const { initiator, target, proc } = ctx;

    target.affects.addLongEffect({
      action: this.name,
      duration: initiator.stats.val('spellLength'),
      initiator,
      proc,
      onCast(game) {
        curseEffect.cast(initiator, target, game, { duration: this.duration, proc: this.proc });
      },
    });
  }
}

export class CurseEffect extends LongMagic {
  run(ctx: BaseActionContext) {
    const { target } = ctx;

    const effect = this.effectVal(ctx);
    target.stats.down('phys.attack', effect);
    target.stats.down('phys.defence', effect);
  }
}

export const curse = new Curse(params);
export const curseEffect = new CurseEffect(params);
