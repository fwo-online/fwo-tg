import type { EffectType } from '@fwo/shared';
import { floatNumber } from '../../utils/floatNumber';
import type { Player } from '../PlayersService';
import { Magic, type MagicArgs } from './MagicConstructor';
import type { ActionType } from './types';
import type { BaseActionContext } from '@/arena/Constuructors/BaseActionContext';

export interface DmgMagicArgs extends MagicArgs {
  dmgType: EffectType;
}

export interface DmgMagic extends Magic {}
/**
 * Общий конструктор не длительных магий
 */
export abstract class DmgMagic extends Magic {
  actionType: ActionType = 'dmg-magic';

  /**
   * Создание магии
   */
  constructor({ dmgType, ...magObj }: DmgMagicArgs) {
    super(magObj);
    this.effectType = dmgType;
  }

  /**
   * Возвращает шанс прохождения магии
   */
  effectVal(ctx: BaseActionContext): number {
    const effect = this.getEffectVal(ctx);
    const modifiedEffect = this.modifyEffect(effect, ctx);

    ctx.status.effect = modifiedEffect;

    return modifiedEffect;
  }

  modifyEffect(effect: number, { initiator, target }: BaseActionContext): number {
    effect = this.applyCasterModifiers(effect, initiator);

    if (this.effectType !== 'clear') {
      effect = this.applyTargetModifiers(effect, target);
    }

    return floatNumber(effect);
  }

  applyCasterModifiers(effect: number, initiator: Player): number {
    return effect * (1 + 0.004 * initiator.stats.val('magic.attack'));
  }

  applyTargetModifiers(effect: number, target: Player): number {
    return effect * (1 - 0.002 * target.stats.val('magic.defence'));
  }

  /**
   * Функция списывающая с кастера требуемое
   * кол-во единиц за использование магии
   * Если кастеру хватило mp/en продолжаем,если нет, то возвращаем false
   */
  calculateExp(ctx: BaseActionContext): void {
    const effects = ctx.initiator.affects.getEffectsByAction('glitch');
    if (ctx.initiator.isAlly(ctx.target) && !effects.length) {
      ctx.status.exp = 0;
    } else {
      const dmgExp = this.getEffectExp(ctx, ctx.status.effect, this.baseExp);
      ctx.status.exp = dmgExp;
    }
  }

  getEffectExp(_ctx: BaseActionContext, effect: number, baseExp = 0) {
    return Math.round(effect * 8) + baseExp;
  }
}
