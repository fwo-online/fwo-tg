import type { BaseActionContext } from '@/arena/Constuructors/BaseAction';
import { PassiveSkillConstructor } from '@/arena/Constuructors/PassiveSkillConstructor';

abstract class IncreaseEffectSkill extends PassiveSkillConstructor {
  abstract weaponTypes: string[];

  run(ctx: BaseActionContext) {
    ctx.initiator.affects.addPassive({
      action: this.name,
      initiator: ctx.initiator,
      value: 0,
      onBeforeDamageDeal: (ctx) => {
        this.onBeforeDamageDeal(ctx);
      },
    });
  }

  onBeforeDamageDeal(ctx: BaseActionContext) {
    if (ctx.action.actionType !== 'phys') {
      return;
    }

    const { initiator, target, game } = ctx;
    const context = this.createContext(initiator, target, game);
    if (!this.isActive(ctx.initiator)) {
      return;
    }

    if (!initiator.weapon.isOfType(this.weaponTypes)) {
      return;
    }

    if (!this.checkChance(ctx)) {
      return;
    }

    ctx.status.effect *= 1 + this.getEffect(ctx) / 100;

    ctx.addAffect(this, context);
  }
}

export default IncreaseEffectSkill;
