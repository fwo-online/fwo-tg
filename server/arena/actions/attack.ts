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
    const damage = effectService.damage(ctx);

    if (damage > 0) {
      ctx.target.affects.addEffect({
        action: this.name,
        initiator: ctx.initiator,
        value: damage,
        onBeforeAction(ctx, affect) {
          attack.onBeforeAction(ctx, affect);
        },
      });
    }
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
