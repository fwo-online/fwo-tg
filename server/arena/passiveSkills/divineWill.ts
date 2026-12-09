import type { BaseActionContext } from '@/arena/Constuructors/BaseAction';
import { Magic } from '@/arena/Constuructors/MagicConstructor';
import { PassiveSkillConstructor } from '@/arena/Constuructors/PassiveSkillConstructor';
import type { BreaksMessage, SuccessArgs } from '@/arena/Constuructors/types';
import CastError from '@/arena/errors/CastError';

const affectName = 'CHANCE_FAIL';

class DivineWill extends PassiveSkillConstructor {
  constructor() {
    super({
      name: 'divineWill',
      displayName: 'Воля богов',
      description: 'Боги вмешиваются в исход заклинания, превращая провал в успех — или наоборот',
      chance: [5],
      effect: [0],
      bonusCost: [],
    });
  }

  run(ctx: BaseActionContext) {
    const { initiator } = ctx;

    initiator.affects.addPassive({
      action: this.name,
      initiator,
      value: 0,
      onBeforeAction(ctx) {
        divineWill.onBeforeAction(ctx);
      },
      onCastFail(ctx, reason) {
        return divineWill.onCastFail(ctx, reason);
      },
    });
  }

  isActive(): boolean {
    return true;
  }

  getChance() {
    return this.chance[0];
  }

  onCastFail(
    ctx: BaseActionContext,
    reason: SuccessArgs | SuccessArgs[] | BreaksMessage,
  ): SuccessArgs | SuccessArgs[] | undefined {
    if (!(ctx.action instanceof Magic)) {
      return;
    }

    if (reason !== affectName) {
      return;
    }

    const { initiator, target, game } = ctx;
    const context = this.createContext(initiator, target, game);

    if (this.checkChance(context)) {
      return ctx.addAffect(this, context);
    }
  }

  onBeforeAction(ctx: BaseActionContext) {
    if (!(ctx.action instanceof Magic)) {
      return;
    }

    const { initiator, target, game } = ctx;
    const context = this.createContext(initiator, target, game);

    if (this.checkChance(context)) {
      throw new CastError(this.getSuccessResult(context));
    }
  }
}

export const divineWill = new DivineWill();
