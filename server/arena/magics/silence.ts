import { OrderType } from '@fwo/shared';
import type { BaseActionContext } from '@/arena/Constuructors/BaseAction';
import type { MagicArgs } from '@/arena/Constuructors/MagicConstructor';
import { CommonMagic } from '../Constuructors/CommonMagicConstructor';

/**
 * Безмолвие
 * Основное описание магии общее требовани есть в конструкторе
 */
const params = Object.freeze<MagicArgs>({
  name: 'silence',
  displayName: 'Безмолвие',
  desc: '',
  cost: 16,
  baseExp: 80,
  costType: 'mp',
  lvl: 4,
  orderType: OrderType.All,
  aoeType: 'target',
  magType: 'bad',
  chance: ['1d60+30', '1d30+55', '1d10+75'],
  profList: ['m'],
  branches: ['arcana'],
  effect: [],
});

class Silence extends CommonMagic {
  run(ctx: BaseActionContext) {
    const { initiator, target } = ctx;

    target.affects.addEffect({
      action: this.name,
      proc: initiator.proc,
      initiator,
      onBeforeAction(ctx) {
        silence.cast(ctx.initiator, ctx.target, ctx.game);
      },
    });
  }
}

export const silence = new Silence(params);
