import type { BaseActionContext } from '@/arena/Constuructors/BaseAction';
import { PassiveSkillConstructor } from '@/arena/Constuructors/PassiveSkillConstructor';
import type { SuccessArgs } from '@/arena/Constuructors/types';
import { italic } from '@/utils/formatString';

class CriticalStrike extends PassiveSkillConstructor {
  constructor() {
    super({
      name: 'criticalStrike',
      displayName: '🎯 Двойной урон',
      description: 'Атака оружием дальнего боя имеет шанс нанести двойной урон',
      profList: { l: 1 },
      chance: [10, 15, 20, 25, 30, 35],
      effect: [100, 100, 100, 100, 100, 100],
      bonusCost: [10, 20, 30, 40, 60, 80],
      weaponTypes: ['range'],
      actionTypes: ['phys'],
    });
  }

  run(ctx: BaseActionContext) {
    const { initiator } = ctx;

    initiator.affects.addPassive({
      action: this.name,
      initiator,
      value: 0,
      onBeforeDamageDeal(ctx) {
        criticalStrike.onBeforeDamageDeal(ctx);
      },
    });
  }

  onBeforeDamageDeal(ctx: BaseActionContext) {
    if (!this.canTrigger(ctx) || !ctx.action.effectType) {
      return;
    }

    ctx.status.mulEffectPart(ctx.action.effectType, 2);

    ctx.addAffect(this, ctx.clone());
  }

  customMessage(args: SuccessArgs) {
    return `${italic(args.action)}`;
  }
}

export const criticalStrike = new CriticalStrike();
