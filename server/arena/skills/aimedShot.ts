import { OrderType } from '@fwo/shared';
import type { BaseActionContext } from '@/arena/Constuructors/BaseAction';
import type { Affect } from '@/arena/Constuructors/interfaces/Affect';
import { bold, italic } from '@/utils/formatString';
import { Skill } from '../Constuructors/SkillConstructor';
import type { BreaksMessage, SuccessArgs } from '../Constuructors/types';
import { hasReasonActionType } from '../Constuructors/utils';

/**
 * 🎯 Прицельный выстрел
 * Усиливает следующую атаку дальнего боя, значительно увеличивая её урон
 */
class AimedShot extends Skill {
  constructor() {
    super({
      name: 'aimedShot',
      displayName: '🎯 Прицельный выстрел',
      desc: 'Усиливает следующую атаку дальнего боя: наносит повышенный урон и игнорирует увёртку цели',
      cost: [10, 12, 14],
      proc: 20,
      baseExp: 25,
      costType: 'en',
      orderType: OrderType.Self,
      aoeType: 'target',
      chance: [85, 90, 95],
      effect: [1.25, 1.35, 1.5],
      profList: { l: 2 },
      bonusCost: [10, 20, 30],
      branch: 'marksman',
      branches: ['marksman'],
      weaponTypes: ['range'],
    });
  }

  run(ctx: BaseActionContext) {
    const { initiator } = ctx;
    const multiplier = this.getEffect(initiator);

    initiator.affects.addEffect({
      action: this.name,
      initiator,
      value: multiplier,
      onBeforeDamageDeal(ctx, affect) {
        aimedShot.onBeforeDamageDeal(ctx, affect);
      },
      onCastFail(ctx, reason) {
        return aimedShot.onCastFail(ctx, reason);
      },
    });

    ctx.status.effect = multiplier;
    this.calculateExp(ctx);
  }

  onBeforeDamageDeal(ctx: BaseActionContext, affect: Affect) {
    if (!ctx.action.isOfType('phys') || !this.checkWeapon(ctx.initiator)) {
      return;
    }

    const mult = affect.value ?? 1.25;
    ctx.status.mulEffect(mult);

    ctx.initiator.affects.removeEffectsByAction(this.name);
  }

  onCastFail(ctx: BaseActionContext, reason: SuccessArgs | SuccessArgs[] | BreaksMessage): boolean {
    if (!ctx.action.isOfType('phys') || !this.checkWeapon(ctx.initiator)) {
      return false;
    }

    return hasReasonActionType(reason, 'dodge');
  }

  customMessage(args: SuccessArgs) {
    return `${bold(args.initiator.nick)} использовал ${italic(this.displayName)}`;
  }
}

export const aimedShot = new AimedShot();
export default aimedShot;
