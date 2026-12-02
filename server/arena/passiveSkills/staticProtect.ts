import type { BaseActionContext } from '@/arena/Constuructors/BaseAction';
import { PassiveSkillConstructor } from '@/arena/Constuructors/PassiveSkillConstructor';
import CastError from '@/arena/errors/CastError';

class StaticProtect extends PassiveSkillConstructor {
  constructor() {
    super({
      name: 'staticProtect',
      displayName: 'Статичная защита',
      description: 'Пассивный шанс заблокировать атаку',
      chance: [0],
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
      onBeforeDamageRecieve(ctx) {
        staticProtect.onBeforeDamageRecieve(ctx);
      },
    });
  }

  getChance({ initiator, target }: BaseActionContext) {
    console.log(target.nick, initiator.nick);
    const attack = target.stats.val('phys.attack') * target.proc;
    const protect = initiator.stats.val('static.defence');

    const ratio = attack / protect;

    const chance = Math.round((1 - (1 - Math.exp(-2 * ratio))) * 100);

    console.debug(
      `staticProtect:: chance ${chance}, attack ${attack} protect ${protect} ratio ${ratio}`,
    );

    return chance;
  }

  onBeforeDamageRecieve(ctx: BaseActionContext) {
    if (!ctx.action.isOfType('phys')) {
      return;
    }

    const { initiator, target, game } = ctx;
    const context = this.createContext(target, initiator, game);

    if (this.canTrigger(context)) {
      throw new CastError(this.getSuccessResult(context));
    }
  }
}

export const staticProtect = new StaticProtect();
