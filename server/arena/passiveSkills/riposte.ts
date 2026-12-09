import { attack } from '@/arena/actions';
import type { BaseAction, BaseActionContext } from '@/arena/Constuructors/BaseAction';
import { PassiveSkillConstructor } from '@/arena/Constuructors/PassiveSkillConstructor';
import type { FailArgs } from '@/arena/Constuructors/types';
import { hasReasonActionType } from '@/arena/Constuructors/utils';
import type { Player } from '@/arena/PlayersService';
import { italic } from '@/utils/formatString';

/**
 * Counterattacks produced by Riposte. A parried counter must not start another
 * counter in the same chain; this set is keyed only by the cloned attack action.
 */
const counterAttacks = new WeakSet<BaseAction>();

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
      branch: 'duelist',
      branches: ['duelist'],
    });
  }

  run() {
    const { initiator } = this.params;
    initiator.affects.addPassive({
      action: this.name,
      initiator,
      onBeforeAction(ctx, action) {
        riposte.onBeforeAction(ctx, action);
      },
      onAfterCastPrevented(ctx, _action, affect, result) {
        riposte.onAfterCastPrevented(ctx, affect.initiator, result);
      },
    });
  }

  onBeforeAction(ctx: BaseActionContext, action: BaseAction) {
    if (!counterAttacks.has(action)) {
      return;
    }

    if (ctx.status.affects.some((affect) => affect.action === this.displayName)) {
      return;
    }

    ctx.addAffect(this, this.createContext(ctx.initiator, ctx.target, ctx.game));
  }

  onAfterCastPrevented(ctx: BaseActionContext, defender: Player, result: DeepReadonly<FailArgs>) {
    if (!hasReasonActionType(result.reason, 'parry')) {
      return;
    }

    const attacker = ctx.initiator;
    const { game } = ctx;

    if (defender === attacker) {
      return;
    }

    const rank = defender.getPassiveSkillLevel(this.name);
    const effect = this.effect[rank - 1];
    if (!effect) {
      return;
    }

    const clonedAttack = attack.cloneAction();
    counterAttacks.add(clonedAttack);

    const previousProc = defender.proc;
    defender.setProc(effect / 100);

    try {
      clonedAttack.cast(defender, attacker, game);
    } finally {
      defender.setProc(previousProc);
    }
  }

  customMessage() {
    return italic(this.displayName);
  }
}

export const riposte = new Riposte();
