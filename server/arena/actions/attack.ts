import { OrderType } from '@fwo/shared';
import type { BaseActionContext } from '@/arena/Constuructors/BaseAction';
import { effectService } from '@/arena/EffectService';
import type { Affect } from '../Constuructors/interfaces/Affect';
import PhysConstructor from '../Constuructors/PhysConstructor';
import CastError from '../errors/CastError';

/**
 * Физическая атака
 */
class Attack extends PhysConstructor {
  constructor() {
    super({
      name: 'attack',
      displayName: 'Атака',
      desc: 'Атака',
      lvl: 0,
      orderType: OrderType.All,
    });
  }

  /**
   * Кастомный обработчик атаки
   */
  run(ctx: BaseActionContext) {
    const { initiator, target } = ctx;

    target.affects.addEffect({
      action: this.name,
      initiator,
      value: ctx.status.effect,
      onBeforeAction(ctx, affect) {
        attack.onBeforeAction(ctx, affect);
      },
    });

    effectService.damage(ctx);
  }

  onBeforeAction(ctx: BaseActionContext, affect: Affect) {
    if (ctx.action.actionType !== 'heal') {
      return;
    }

    const { initiator, game } = ctx;
    const context = this.createContext(affect.initiator, initiator, game);

    throw new CastError(this.getSuccessResult(context));
  }
}

export const attack = new Attack();
