import { OrderType } from '@fwo/shared';
import type { BaseActionContext } from '@/arena/Constuructors/BaseAction';
import { Skill } from '@/arena/Constuructors/SkillConstructor';
import type { SuccessArgs } from '@/arena/Constuructors/types';
import { stun } from '@/arena/effects';
import CastError from '@/arena/errors/CastError';
import { bold, italic } from '@/utils/formatString';

class ShieldBash extends Skill {
  constructor() {
    super({
      name: 'shieldBash',
      displayName: 'Удар щитом',
      desc: 'Требует щит в свободной руке. С шансом оглушает противника до конца текущего раунда, прерывая его последующие действия. Не наносит урона.',
      cost: [10, 12, 14],
      costType: 'en',
      proc: 25,
      baseExp: 0,
      orderType: OrderType.Enemy,
      aoeType: 'target',
      chance: [50, 65, 75],
      effect: [1, 1, 1],
      profList: { w: 1 },
      bonusCost: [10, 20, 30],
      branches: ['guardian'],
    });
  }

  override fitsCheck(ctx: BaseActionContext): void {
    super.fitsCheck(ctx);
    if (!ctx.initiator.offHand.isOfType(['shield'])) {
      throw new CastError('NO_SHIELD');
    }
  }

  run(ctx: BaseActionContext) {
    const { initiator, target } = ctx;

    target.affects.addEffect({
      action: stun.name,
      initiator,
      onBeforeAction(ctx, affect) {
        stun.onBeforeAction(ctx, affect);
      },
    });
  }

  customMessage(args: SuccessArgs) {
    return `${bold(args.initiator.nick)} оглушил ${bold(args.target.nick)} умением ${italic(this.displayName)}`;
  }
}

export const shieldBash = new ShieldBash();
