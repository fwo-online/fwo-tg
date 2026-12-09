import { OrderType } from '@fwo/shared';
import { BaseAction, type BaseActionContext } from '@/arena/Constuructors/BaseAction';
import type { BaseActionContextOptions } from '@/arena/Constuructors/BaseActionContext';
import type { ActionType } from '../Constuructors/types';
import type Game from '../GameService';
import type { Player } from '../PlayersService';

/**
 * Класс регенерации
 */

class Regeneration extends BaseAction {
  name = 'regeneration' as const;
  displayName = 'Восстановление';
  desc = 'Регенерация маны/энергии';
  lvl = 0;
  orderType = OrderType.Self;
  actionType: ActionType = 'regeneration';

  /**
   * Каст регенерации
   * Регенерация срабатывает даже при атаке на цель
   * @param initiator Объект кастера
   * @param target Объект цели
   * @param game Объект игры (не обязателен)
   */
  // eslint-disable-next-line class-methods-use-this
  cast(initiator: Player, target: Player, game: Game, options: BaseActionContextOptions) {
    const ctx = this.createContext(initiator, target, game, options);
    this.run(ctx);
    return ctx;
  }

  run({ initiator, proc }: BaseActionContext) {
    if (initiator.prof === 'l' || initiator.prof === 'w') {
      const val = initiator.stats.val('regen.en') * proc; // размер восстан
      initiator.stats.up('en', Math.min(val, initiator.stats.val('base.en')));
    } else {
      const val = initiator.stats.val('regen.mp') * proc; // размер восстан
      initiator.stats.up('mp', Math.min(val, initiator.stats.val('base.mp')));
    }
  }
}
export default new Regeneration();
