import type { BaseAction, BaseActionContext } from '@/arena/Constuructors/BaseAction';
import { PassiveSkillConstructor } from '@/arena/Constuructors/PassiveSkillConstructor';
import type { SuccessArgs } from '@/arena/Constuructors/types';
import { bold, italic } from '@/utils/formatString';

class Unyielding extends PassiveSkillConstructor {
  constructor() {
    super({
      name: 'unyielding',
      displayName: 'Несокрушимость',
      description:
        'Пока текущее здоровье строго ниже 30% максимального, снижает весь получаемый урон на 10/20/25%',
      chance: [100, 100, 100],
      effect: [10, 20, 25],
      profList: { w: 1 },
      bonusCost: [10, 20, 30],
      branch: 'guardian',
    });
  }

  run() {
    const { initiator } = this.params;
    initiator.affects.addPassive({
      action: this.name,
      initiator,
      onBeforeTakeDamage(ctx, action) {
        unyielding.onBeforeTakeDamage(ctx, action);
      },
    });
  }

  onBeforeTakeDamage(ctx: BaseActionContext, _action: BaseAction) {
    const target = ctx.target;
    if (!this.isActive(target)) {
      return;
    }
    const maxHp = target.stats.val('base.hp');
    if (!(maxHp > 0) || target.stats.val('hp') / maxHp >= 0.3) {
      return;
    }

    const context = this.createContext(target, target, ctx.game);
    const power = this.getEffect(context);
    ctx.status.mulEffect(1 - power / 100);
    context.status.effect = power;
    ctx.addAffect(this, context);
  }

  customMessage(args: SuccessArgs) {
    return `${italic(this.displayName)}: ${bold(args.target.nick)} снижает получаемый урон на ${args.effect}%`;
  }
}

export const unyielding = new Unyielding();
