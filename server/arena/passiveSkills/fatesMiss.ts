import type { BaseActionContext } from '@/arena/Constuructors/BaseAction';
import { PassiveSkillConstructor } from '@/arena/Constuructors/PassiveSkillConstructor';
import type { ActionType } from '@/arena/Constuructors/types';
import CastError from '@/arena/errors/CastError';

class FatesMiss extends PassiveSkillConstructor {
  actionType: ActionType = 'miss';

  constructor() {
    super({
      name: 'fatesMiss',
      displayName: 'Промах судьбы',
      description: 'Даже точный удар может отклониться, если того пожелает судьба',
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
      onBeforeDamageDeal(ctx) {
        fatesMiss.onBeforeDamageDeal(ctx);
      },
    });
  }

  isActive(): boolean {
    return true;
  }

  getChance() {
    return this.chance[0];
  }

  onBeforeDamageDeal(ctx: BaseActionContext) {
    if (!ctx.action.isOfType('phys')) {
      return;
    }

    const { initiator, target, game } = ctx;
    const context = this.createContext(initiator, target, game);

    if (this.checkChance(context)) {
      throw new CastError(this.getSuccessResult(context));
    }
  }
}

export const fatesMiss = new FatesMiss();
