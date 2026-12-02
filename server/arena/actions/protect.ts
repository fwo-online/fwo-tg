import { OrderType } from '@fwo/shared';
import type { BaseActionContext } from '@/arena/Constuructors/BaseActionContext';
import type { ActionType } from '@/arena/Constuructors/types';
import { ProtectConstructor } from '../Constuructors/ProtectConstructor';

/**
 * Класс защиты
 */
class Protect extends ProtectConstructor {
  name = 'protect' as const;
  displayName = 'Защита';
  desc = 'Защита от физических атак';
  lvl = 0;
  orderType = OrderType.All;
  actionType: ActionType = 'protect';

  run(ctx: BaseActionContext) {
    const { initiator, target } = ctx;
    const protectValue = initiator.stats.val('phys.defence') * ctx.proc;
    target.stats.up('phys.defence', protectValue);

    target.affects.addEffect({
      action: this.name,
      initiator,
      value: protectValue,
      proc: ctx.proc,
      onBeforeDamageRecieve(ctx) {
        protect.onBeforeDamageRecieve(ctx);
      },
    });
  }
}

export const protect = new Protect();
