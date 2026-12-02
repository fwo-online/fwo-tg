import type { OrderType } from '@fwo/shared';
import type { ActionKey } from '@/arena/ActionService';
import { BaseAction, type BaseActionContext } from '@/arena/Constuructors/BaseAction';
import type { BaseActionContextOptions } from '@/arena/Constuructors/BaseActionContext';
import { floatNumber } from '../../utils/floatNumber';
import type Game from '../GameService';
import MiscService from '../MiscService';
import type { Player } from '../PlayersService';
import type { ActionType, CustomMessage } from './types';

export interface HealArgs {
  name: ActionKey;
  displayName: string;
  desc: string;
  lvl: number;
  orderType: OrderType;
}

export interface Heal extends HealArgs, CustomMessage {}
/**
 * Heal Class
 */
export abstract class Heal extends BaseAction {
  actionType: ActionType = 'heal';

  constructor(params: HealArgs) {
    super();
    Object.assign(this, params);
  }

  /**
   * Основная функция выполнения. Из неё дёргаются все зависимости
   * Общий метод каста магии
   * в нём выполняются общие функции для всех магий
   * @param initiator Объект кастера
   * @param target Объект цели
   * @param game Объект игры (не обязателен)
   */
  cast(initiator: Player, target: Player, game: Game, options: BaseActionContextOptions) {
    const ctx = this.createContext(initiator, target, game, options);

    try {
      this.onBeforeRun(ctx);
      this.run(ctx);
      // Получение экспы за хил следует вынести в отдельный action следующий
      // за самим хилом, дабы выдать exp всем хиллерам после формирования
      // общего массива хила
      this.calculateExp(ctx);
      // this.backToLife();
      this.next(ctx);
    } catch (e) {
      this.handleCastError(ctx, e);
    }

    return ctx;
  }

  /**
   * Функция выполняет проверку, является ли хил "воскресившим", т.е если
   * цель до выполнения лечения имела статус "isDead", а после хила имеет хп > 0
   * Значит накидываем хилеру 1 голды :)
   */
  // backToLife() {}

  /**
   * Функция вычисления размера хила
   * @return размер хила
   */
  effectVal(ctx: BaseActionContext): number {
    const proc = ctx.proc ?? 0;
    const { min, max } = ctx.initiator.stats.val('heal');

    const allHeal = MiscService.randFloat(min, max) * proc;

    ctx.status.effect = floatNumber(allHeal);

    return ctx.status.effect;
  }

  calculateExp(ctx: BaseActionContext): void {
    if (ctx.initiator.isAlly(ctx.target)) {
      const healEffect = ctx.status.effect;

      ctx.status.exp = Math.round(healEffect * 10);
    } else {
      ctx.status.exp = 0;
    }

    ctx.status.expArr = [
      {
        initiator: ctx.initiator,
        target: ctx.target,
        exp: ctx.status.exp,
        val: ctx.status.effect,
      },
    ];
  }
}
