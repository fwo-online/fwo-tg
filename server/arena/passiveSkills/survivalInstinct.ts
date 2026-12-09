import type { BaseAction, BaseActionContext } from '@/arena/Constuructors/BaseAction';
import { PassiveSkillConstructor } from '@/arena/Constuructors/PassiveSkillConstructor';
import CastError from '@/arena/errors/CastError';

/**
 * 🏃 Инстинкт выживания
 * Ниже 35% HP даёт шанс увернуться от физической атаки.
 */
class SurvivalInstinct extends PassiveSkillConstructor {
  threshold = 0.35;

  constructor() {
    super({
      name: 'survivalInstinct',
      displayName: '🏃 Инстинкт выживания',
      description:
        'Когда здоровье строго ниже 35%, даёт шанс 5/10/15% увернуться от физической атаки оружием',
      chance: [5, 10, 15],
      effect: [0, 0, 0],
      profList: { l: 1 },
      bonusCost: [10, 20, 30],
      branch: 'scout',
      branches: ['scout'],
    });
  }

  run() {
    const { initiator } = this.params;

    initiator.affects.addPassive({
      action: this.name,
      initiator,
      value: 0,
      onBeforeDamageRecieve(ctx, action) {
        survivalInstinct.onBeforeDamageRecieve(ctx, action);
      },
    });
  }

  onBeforeDamageRecieve(ctx: BaseActionContext, action: BaseAction) {
    if (action.actionType !== 'phys') {
      return;
    }

    const target = ctx.target;
    const maxHp = target.stats.val('base.hp');
    const curHp = target.stats.val('hp');

    if (maxHp <= 0 || curHp / maxHp >= this.threshold) {
      return;
    }

    this.createContext(target, ctx.initiator, ctx.game);
    if (!this.isActive(this.context.initiator) || !this.checkChance(this.context)) {
      return;
    }

    const result = this.getSuccessResult(this.context);
    result.actionType = 'dodge';
    throw new CastError(result);
  }
}

export const survivalInstinct = new SurvivalInstinct();
export default survivalInstinct;
