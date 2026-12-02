import { type ActionType, EffectType, values } from '@fwo/shared';
import { BaseAction, type BaseActionContext } from '@/arena/Constuructors/BaseAction';
import type { BaseActionContextOptions } from '@/arena/Constuructors/BaseActionContext';
import { floatNumber } from '@/utils/floatNumber';
import CastError from '../errors/CastError';
import type GameService from '../GameService';
import MiscService from '../MiscService';
import type { Player } from '../PlayersService';

/**
 * Конструктор физической атаки
 * (возможно физ скилы)
 * @todo Сейчас при отсутствие защиты на цели, не учитывается статик протект(
 * ???) Т.е если цель не защищается атака по ней на 95% удачна
 * */
export default abstract class PhysConstructor extends BaseAction {
  displayName: string;
  desc: string;
  lvl: number;
  actionType: ActionType = 'phys';
  effectType = EffectType.Physical;

  constructor(atkAct) {
    super();

    this.name = atkAct.name;
    this.displayName = atkAct.displayName;
    this.desc = atkAct.desc;
    this.lvl = atkAct.lvl;
    this.orderType = atkAct.orderType;
  }

  /**
   * Основная функция выполнения. Из неё дёргаются все зависимости
   * Общий метод для скилов физической атаки
   * @param initiator Объект кастера
   * @param target Объект цели
   * @param game Объект игры
   */
  cast(initiator: Player, target: Player, game: GameService, options: BaseActionContextOptions) {
    const ctx = this.createContext(initiator, target, game, options);

    try {
      this.fitsCheck(ctx);
      this.calculateHit(ctx);

      this.onBeforeRun(ctx);
      this.run(ctx);
      this.calculateExp(ctx);

      this.next(ctx);
    } catch (e) {
      this.handleCastError(ctx, e);
    }

    return ctx;
  }

  /**
   * Проверка флагов влияющих на физический урон
   */
  fitsCheck(ctx: BaseActionContext) {
    if (!ctx.initiator.weapon.hasWeapon()) {
      throw new CastError('NO_WEAPON');
    }
  }

  calculateHit(ctx: BaseActionContext) {
    const hit = ctx.initiator.stats.val('hit');

    values(EffectType).forEach((effectType) => {
      const minMax = hit[effectType];
      if (minMax && (minMax.min > 0 || minMax.max > 0)) {
        const hit = MiscService.randFloat(minMax.min ?? 0, minMax.max ?? 0);
        const effect = floatNumber(hit * ctx.proc);

        ctx.status.setEffectPart(effectType, effect);
      }
    });
  }

  getEffectExp({ initiator, target }: BaseActionContext, effect: number) {
    const effects = initiator.affects.getEffectsByAction('glitch');
    if (initiator.isAlly(target) && !effects.length) {
      return 0;
    } else {
      return Math.round(effect * 8);
    }
  }

  /**
   * Рассчитываем полученный exp
   */
  calculateExp(ctx: BaseActionContext) {
    ctx.status.exp = this.getEffectExp(ctx, ctx.status.effect);
  }
}
