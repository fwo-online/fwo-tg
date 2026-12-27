import { attack } from '@/arena/actions';
import type { BaseActionContext } from '@/arena/Constuructors/BaseAction';
import type { Affect } from '@/arena/Constuructors/interfaces/Affect';
import { PassiveSkillConstructor } from '@/arena/Constuructors/PassiveSkillConstructor';
import type { FailArgs } from '@/arena/Constuructors/types';
import { hasReasonActionType } from '@/arena/Constuructors/utils';
import { italic } from '@/utils/formatString';

const RIPOSTE_TAG = 'riposte';

/**
 * Контрудар
 */
class Riposte extends PassiveSkillConstructor {
  constructor() {
    super({
      name: 'riposte',
      displayName: '🛡️ Контрудар',
      description:
        'После успешного парирования немедленно совершает бесплатную полноценную ответную атаку по атаковавшему врагу',
      chance: [100, 100, 100],
      effect: [20, 40, 60],
      profList: { w: 1 },
      bonusCost: [10, 20, 30],
      branches: ['duelist'],
    });
  }

  run(ctx: BaseActionContext) {
    const { initiator } = ctx;

    initiator.affects.addPassive({
      action: this.name,
      initiator,
      value: 0,
      onBeforeAction(ctx, affect) {
        riposte.onBeforeAction(ctx, affect);
      },
      onAfterCastPrevented(ctx, affect, result) {
        riposte.onAfterCastPrevented(ctx, affect, result);
      },
    });
  }

  onBeforeAction(ctx: BaseActionContext, _affect: Affect) {
    if (!ctx.tags.includes(RIPOSTE_TAG)) {
      return;
    }

    if (ctx.status.affects.some((affect) => affect.action === this.displayName)) {
      return;
    }

    ctx.addAffect(this, this.createContext(ctx.initiator, ctx.target, ctx.game));
  }

  onAfterCastPrevented(ctx: BaseActionContext, affect: Affect, result: DeepReadonly<FailArgs>) {
    if (!hasReasonActionType(result.reason, 'parry')) {
      return;
    }

    const defender = affect.initiator;
    const attacker = ctx.initiator;

    if (defender === attacker) {
      return;
    }

    const rank = defender.getPassiveSkillLevel(this.name);
    const effect = this.effect[rank - 1];
    if (!effect) {
      return;
    }

    attack.cast(defender, attacker, ctx.game, {
      proc: effect / 100,
      tags: [RIPOSTE_TAG],
    });
  }

  customMessage() {
    return italic(this.displayName);
  }
}

export const riposte = new Riposte();
