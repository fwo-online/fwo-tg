import type { BaseAction, BaseActionContext } from '@/arena/Constuructors/BaseAction';
import { PassiveSkillConstructor } from '@/arena/Constuructors/PassiveSkillConstructor';
import type { SuccessArgs } from '@/arena/Constuructors/types';
import { bold, italic } from '@/utils/formatString';

class DesperateFury extends PassiveSkillConstructor {
  constructor() {
    super({
      name: 'desperateFury',
      displayName: 'Отчаянная ярость',
      description:
        'Пока текущее здоровье ниже 30% максимального, увеличивает урон от физических и прямых магических на 10/20/25%.',
      chance: [100, 100, 100],
      effect: [10, 20, 25],
      profList: { w: 1 },
      bonusCost: [10, 20, 30],
      branch: 'berserker',
      actionTypes: ['phys', 'dmg-magic', 'aoe-dmg-magic'],
    });
  }

  run() {
    const { initiator } = this.params;
    initiator.affects.addPassive({
      action: this.name,
      initiator,
      onBeforeDamageDeal(ctx, action) {
        desperateFury.onBeforeDamageDeal(ctx, action);
      },
    });
  }

  onBeforeDamageDeal(ctx: BaseActionContext, action: BaseAction) {
    const attacker = ctx.initiator;
    if (!this.canTrigger(ctx, action)) {
      return;
    }
    const maxHp = attacker.stats.val('base.hp');
    if (!(maxHp > 0) || attacker.stats.val('hp') / maxHp >= 0.3) {
      return;
    }

    const context = this.createContext(attacker, ctx.target, ctx.game);
    const power = this.getEffect(context);
    ctx.status.mulEffect(1 + power / 100);
    context.status.effect = power;
    ctx.addAffect(this, context);
  }

  customMessage(args: SuccessArgs) {
    return `${italic(this.displayName)}: ${bold(args.initiator.nick)} увеличивает наносимый урон на ${args.effect}%`;
  }
}

export const desperateFury = new DesperateFury();
