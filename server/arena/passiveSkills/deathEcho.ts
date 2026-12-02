import type { BaseActionContext, BaseActionParams } from '@/arena/Constuructors/BaseAction';
import { Magic } from '@/arena/Constuructors/MagicConstructor';
import { PassiveSkillConstructor } from '@/arena/Constuructors/PassiveSkillConstructor';
import CastError from '@/arena/errors/CastError';

class DeathEcho extends PassiveSkillConstructor {
  constructor() {
    super({
      name: 'deathEcho',
      displayName: 'Отголосок смерти',
      description: 'Отголосок смерти цепляется за тебя, истощая силы и удачу.',
      chance: [5, 10, 25, 50],
      effect: [10, 25, 50, 90],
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
        deathEcho.onBeforeAction(ctx);
      },
      onCast(game) {
        deathEcho.onCast({ initiator, target: initiator, game });
      },
    });
  }

  onCast({ initiator, target, game }: BaseActionParams) {
    const context = this.createContext(initiator, target, game);
    const effect = 1 - this.getEffect(context) / 100;

    initiator.stats.mul('magic.attack', effect);
    initiator.stats.mul('magic.defence', effect);
    initiator.stats.mul('phys.attack', effect);
    initiator.stats.mul('phys.defence', effect);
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

export const deathEcho = new DeathEcho();
