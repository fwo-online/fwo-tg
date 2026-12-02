import type { BaseActionContext } from '@/arena/Constuructors/BaseAction';
import { PassiveSkillConstructor } from '@/arena/Constuructors/PassiveSkillConstructor';
import type { ActionType, BreaksMessage, SuccessArgs } from '@/arena/Constuructors/types';
import { hasReasonActionType } from '@/arena/Constuructors/utils';

abstract class CounterEvasionSkill extends PassiveSkillConstructor {
  abstract weaponTypes: string[];
  abstract affectedActionTypes: ActionType[];

  run(ctx: BaseActionContext) {
    const { initiator } = ctx;
    initiator.affects.addPassive({
      action: this.name,
      initiator: ctx.initiator,
      value: 0,
      onCastFail: (ctx, reason) => {
        return this.onCastFail(ctx, reason);
      },
    });
  }

  checkAffectCanBeHandled(affect: SuccessArgs | SuccessArgs[] | BreaksMessage) {
    return hasReasonActionType(affect, ...this.affectedActionTypes);
  }

  onCastFail(ctx: BaseActionContext, reason: SuccessArgs | SuccessArgs[] | BreaksMessage) {
    const { initiator, target, game } = ctx;
    const context = this.createContext(initiator, target, game);
    if (!this.isActive(ctx.initiator)) {
      return;
    }

    if (!this.checkAffectCanBeHandled(reason)) {
      return;
    }

    if (!initiator.weapon.isOfType(this.weaponTypes)) {
      return;
    }

    if (!this.checkChance(context)) {
      return;
    }

    if (!this.getEffect(context)) {
      return;
    }

    return ctx.addAffect(this, context);
  }
}

export default CounterEvasionSkill;
