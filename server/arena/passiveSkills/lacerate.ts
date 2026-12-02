import type { BaseActionContext } from '@/arena/Constuructors/BaseAction';
import { PassiveSkillConstructor } from '@/arena/Constuructors/PassiveSkillConstructor';
import { bleeding } from '@/arena/effects';

class Lacerate extends PassiveSkillConstructor {
  constructor() {
    super({
      name: 'lacerate',
      displayName: '🩸Рассечение',
      description: 'Шанс на 🩸Кровотечение при атаке режущим оружием',
      chance: [15, 20, 30],
      effect: [100, 100, 100],
      bonusCost: [],
      weaponTypes: ['cut'],
      actionTypes: ['phys'],
    });
  }

  run(ctx: BaseActionContext) {
    const { initiator } = ctx;

    initiator.affects.addPassive({
      action: lacerate.name,
      initiator,
      value: 0,
      onDamageDealt(ctx) {
        lacerate.onDamageDealt(ctx);
      },
    });
  }

  onDamageDealt(ctx: BaseActionContext) {
    if (!this.canTrigger(ctx)) {
      return;
    }

    const { initiator, target, game } = ctx;
    const context = this.createContext(initiator, target, game);

    target.affects.addLongEffect({
      action: bleeding.name,
      duration: initiator.stats.val('spellLength'),
      proc: initiator.proc,
      initiator,
      onCast(game, affect) {
        bleeding.castLongEffect(initiator, target, game, affect);
      },
    });

    ctx.addAffect(this, context);
  }
}

export const lacerate = new Lacerate();
