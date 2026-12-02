import { EffectType, OrderType } from '@fwo/shared';
import type { BaseActionContext } from '@/arena/Constuructors/BaseAction';
import type { Affect } from '@/arena/Constuructors/interfaces/Affect';
import { burning } from '@/arena/effects';
import { floatNumber } from '@/utils/floatNumber';
import { bold, italic } from '@/utils/formatString';
import { Skill } from '../Constuructors/SkillConstructor';
import type { SuccessArgs } from '../Constuructors/types';

/**
 * 🏹🔥 Зажигательная стрела
 * Заряжает следующую атаку дальнего боя огненной смесью: атака наносит урон огнём и поджигает цель на 2 раунда
 */
class FireArrow extends Skill {
  constructor() {
    super({
      name: 'fireArrow',
      displayName: '🏹 Зажигательная стрела',
      desc: 'Заряжает следующую атаку дальнего боя огнём: наносит дополнительный урон огнём и поджигает цель на 2 раунда',
      cost: [12, 14, 16],
      proc: 10,
      baseExp: 25,
      costType: 'en',
      orderType: OrderType.Self,
      aoeType: 'target',
      chance: [80, 85, 90],
      effect: [2, 4, 6],
      profList: { l: 3 },
      bonusCost: [10, 20, 30],
      branch: 'barrage',
      branches: ['barrage'],
      weaponTypes: ['range'],
    });
  }

  run(ctx: BaseActionContext) {
    const { initiator } = ctx;
    const effect = this.getEffect(initiator);

    initiator.affects.addEffect({
      action: this.name,
      initiator,
      value: effect,
      onBeforeDamageDeal(ctx) {
        fireArrow.onBeforeDamageDeal(ctx, this.value);
      },
      onDamageDealt(ctx, affect) {
        fireArrow.onDamageDealt(ctx, affect);
      },
    });

    ctx.status.effect = effect;
    this.calculateExp(ctx);
  }

  /**
   * Добавляем огненный урон
   */
  onBeforeDamageDeal(ctx: BaseActionContext, value: number) {
    if (ctx.action.isOfType('phys') && fireArrow.checkWeapon(ctx.initiator)) {
      ctx.status.addEffectPart(EffectType.Fire, floatNumber(value));
    }
  }

  /**
   * Добавляем горение
   */
  onDamageDealt(ctx: BaseActionContext, affect: Affect) {
    if (ctx.action.isOfType('phys') && fireArrow.checkWeapon(ctx.initiator)) {
      const { initiator, target } = ctx;

      target.affects.addLongEffect({
        action: burning.name,
        duration: 2,
        proc: ctx.proc,
        initiator,
        value: affect.value,
        onCast(game) {
          burning.cast(initiator, target, game, { duration: this.duration, proc: this.proc });
        },
      });

      ctx.initiator.affects.removeEffectsByAction(this.name);
    }
  }

  customMessage(args: SuccessArgs) {
    return `${bold(args.initiator.nick)} использовал ${italic(this.displayName)}`;
  }
}

export const fireArrow = new FireArrow();
export default fireArrow;
