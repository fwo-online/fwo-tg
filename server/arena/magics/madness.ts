import { type ActionType, OrderType } from '@fwo/shared';
import type { BaseActionContext } from '@/arena/Constuructors/BaseAction';
import type { MagicArgs } from '@/arena/Constuructors/MagicConstructor';
import { CommonMagic } from '../Constuructors/CommonMagicConstructor';
import type { Affect } from '../Constuructors/interfaces/Affect';

/**
 * Безумие
 * Основное описание магии общее требовани есть в конструкторе
 */

const actionTypes: ActionType[] = ['phys'];

const params = Object.freeze<MagicArgs>({
  name: 'madness',
  displayName: 'Безумие',
  desc: 'Заставляет цель атаковать саму себя',
  cost: 10,
  baseExp: 80,
  costType: 'mp',
  lvl: 2,
  orderType: OrderType.Enemy,
  aoeType: 'target',
  magType: 'bad',
  chance: ['1d10+75', '1d20+80', '1d20+85'],
  profList: ['m'],
  branches: ['arcana'],
  effect: [],
});

class Madness extends CommonMagic {
  run(ctx: BaseActionContext) {
    const { initiator, target } = ctx;
    target.affects.addEffect({
      action: this.name,
      initiator,
      proc: initiator.proc,
      onBeforeDamageDeal(ctx, affect) {
        return madness.onBeforeDamageDeal(ctx, affect);
      },
    });
  }

  onBeforeDamageDeal(ctx: BaseActionContext, affect: Affect) {
    if (!ctx.action.isOfType(...actionTypes)) {
      return;
    }

    const { initiator, game } = ctx;

    ctx.overrideTarget(initiator);

    ctx.addAffect(this, this.createContext(affect.initiator, initiator, game));
  }
}

export const madness = new Madness(params);
