import type { BaseActionContext, BaseActionParams } from '@/arena/Constuructors/BaseAction';
import { PassiveSkillConstructor } from '@/arena/Constuructors/PassiveSkillConstructor';
import type { SuccessArgs } from '@/arena/Constuructors/types';
import { bold, italic } from '@/utils/formatString';

class NineLives extends PassiveSkillConstructor {
  constructor() {
    super({
      name: 'nineLives',
      displayName: '🐱 Девять жизней',
      description: 'Шанс остаться в живых при получении смертельного урона один раз за бой',
      chance: [10, 20, 33],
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
      onCast(game) {
        nineLives.onCast({ initiator, target: initiator, game });
      },
    });
  }

  onCast(params: BaseActionParams) {
    const { initiator, target, game } = params;
    const context = this.createContext(initiator, target, game);

    if (!this.isActive(initiator)) {
      return;
    }

    if (initiator.stats.val('hp') > 0) {
      return;
    }

    if (!this.checkChance(context)) {
      return;
    }

    const hp = initiator.stats.val('hp');

    initiator.stats.set('hp', 0.05);
    context.status.effect = Math.abs(hp);
    initiator.resetKiller();
    initiator.affects.removeEffectsByAction(this.name);

    this.next(context);
  }

  customMessage(args: SuccessArgs) {
    return `${italic(args.action)} ${bold(args.initiator.nick)} ❤️+${args.effect}/${args.hp}`;
  }
}

export const nineLives = new NineLives();
