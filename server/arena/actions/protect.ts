import { OrderType } from '@fwo/shared';
import type { ActionType } from '@/arena/Constuructors/types';
import { ProtectConstructor } from '../Constuructors/ProtectConstructor';
import type { BaseActionContext } from '@/arena/Constuructors/BaseActionContext';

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
    const protectValue = initiator.stats.val('phys.defence') * initiator.proc;
    target.stats.up('phys.defence', protectValue);

    target.affects.addEffect({
      action: this.name,
      initiator,
      value: protectValue,
      proc: initiator.proc,
      onBeforeDamageRecieve(ctx) {
        protect.onBeforeDamageRecieve(ctx);
      },
    });
  }
}

export const protect = new Protect();
