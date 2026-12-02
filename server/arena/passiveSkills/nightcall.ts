import type { BaseActionContext } from '@/arena/Constuructors/BaseAction';
import { PassiveSkillConstructor } from '@/arena/Constuructors/PassiveSkillConstructor';
import CastError from '@/arena/errors/CastError';

class NightCall extends PassiveSkillConstructor {
  constructor() {
    super({
      name: 'nightcall',
      displayName: '🌕Зов ночи',
      description: 'Даёт имунитет к усыплению',
      chance: [100],
      effect: [],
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
        nightcall.onBeforeAction(ctx);
      },
    });
  }

  onBeforeAction(ctx: BaseActionContext) {
    if (ctx.action.name !== 'sleep') {
      return;
    }

    const { initiator, target, game } = ctx;
    const context = this.createContext(initiator, target, game);

    throw new CastError({
      ...this.getSuccessResult(context),
      actionType: 'passive',
    });
  }
}

export const nightcall = new NightCall();
