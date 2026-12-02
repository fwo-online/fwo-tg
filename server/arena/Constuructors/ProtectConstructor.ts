import type { BaseActionContextOptions } from '@/arena/Constuructors/BaseActionContext';
import type { ActionType } from '@/arena/Constuructors/types';
import type Game from '@/arena/GameService';
import MiscService from '@/arena/MiscService';
import type { Player } from '@/arena/PlayersService';
import CastError from '../errors/CastError';
import { BaseAction, type BaseActionContext } from './BaseAction';

/**
 * Класс защиты
 */
export abstract class ProtectConstructor extends BaseAction {
  actionType: ActionType = 'protect';

  /**
   * Каст протекта
   * @param initiator Объект кастера
   * @param target Объект цели
   * @param game Объект игры
   */
  cast(initiator: Player, target: Player, game: Game, options: BaseActionContextOptions) {
    const ctx = this.createContext(initiator, target, game, options);
    try {
      this.onBeforeRun(ctx);
      this.run(ctx);
    } catch (e) {
      this.handleCastError(ctx, e);
    }

    return ctx;
  }

  abstract run(context: BaseActionContext): void;

  getTargetProtectors({ target }: BaseActionContext) {
    return target.affects.getEffectsByAction(this.name);
  }

  reduceProtection(ctx: BaseActionContext, ratio: number) {
    const effects = this.getTargetProtectors(ctx);

    effects.forEach((effect) => {
      effect.value ??= 0;
      effect.value *= ratio;
    });
  }

  getProtectChance(ctx: BaseActionContext, protect = 0) {
    const attack = ctx.initiator.stats.val('phys.attack') * ctx.proc;
    const ratio = attack / protect;

    const chance = Math.round(Math.exp(-0.33 * ratio) * 100);

    console.log(
      `protect chance:: ${chance}, ratio:: ${ratio}, attack:: ${attack}, protect:: ${protect}, initiator:: ${ctx.initiator.nick}, target:: ${ctx.target.nick}`,
    );
    return chance;
  }

  calculateExp(ctx: BaseActionContext, hit = 1) {
    const defence = ctx.target.stats.val('phys.defence'); // общий показатель защиты цели
    const effects = this.getTargetProtectors(ctx);

    effects.forEach(({ initiator: defender, value = 0 }) => {
      const protect = Math.floor(value * 100) / defence;
      const exp =
        defender.isAlly(ctx.target) && !defender.isAlly(ctx.initiator)
          ? Math.round(hit * 0.2 * protect)
          : 0;

      ctx.status.expArr.push({
        initiator: defender,
        target: ctx.target,
        exp,
      });
    });
  }

  onBeforeDamageRecieve(ctx: BaseActionContext) {
    if (ctx.action.actionType !== 'phys') {
      return;
    }

    const { initiator, target, game, proc } = ctx;
    const context = this.createContext(initiator, target, game, {
      proc,
    });

    const protectors = this.getTargetProtectors(ctx);
    if (!protectors.length) {
      return;
    }

    const protect = protectors.reduce((acc, { value = 0 }) => acc + value, 0);
    const chance = this.getProtectChance(ctx, protect);

    const ratio = Math.min(chance / 100, 0.5);

    if (MiscService.chance(chance)) {
      this.calculateExp(context, ctx.status.effect);
      this.reduceProtection(context, ratio);

      throw new CastError(this.getSuccessResult(context));
    } else {
      this.reduceProtection(context, ratio);
    }
  }
}
