import { EffectType } from '@fwo/shared';
import type { BaseAction, BaseActionContext } from '@/arena/Constuructors/BaseAction';
import { PassiveSkillConstructor } from '@/arena/Constuructors/PassiveSkillConstructor';
import { bleeding } from '@/arena/effects';

class Lacerate extends PassiveSkillConstructor {
  constructor() {
    super({
      name: 'lacerate',
      displayName: '🩸Рассечение',
      description: 'Шанс на 🩸Кровотечение при атаке режущим и колющим оружием',
      chance: [15, 20, 30],
      effect: [20, 40, 60],
      profList: { w: 1 },
      bonusCost: [10, 20, 30],
      branch: 'duelist',
      branches: ['duelist'],
      weaponTypes: ['cut', 'thrust'],
      actionTypes: ['phys'],
    });
  }

  run() {
    const { initiator } = this.params;

    initiator.affects.addPassive({
      action: lacerate.name,
      initiator,
      value: 0,
      onDamageDealt(ctx, action) {
        lacerate.onDamageDealt(ctx, action);
      },
    });
  }

  onDamageDealt(ctx: BaseActionContext, action: BaseAction) {
    if (!this.canTrigger(ctx, action)) {
      return;
    }

    const { initiator, target } = ctx;

    target.affects.addLongEffect({
      action: bleeding.name,
      duration: 2,
      proc: this.getEffect(ctx) / 100,
      value: ctx.status.getPartOrEffect(EffectType.Physical),
      initiator,
      onCast(game, affect) {
        bleeding.castLongEffect(initiator, target, game, affect);
      },
    });

    ctx.addAffect(this, this.context);
  }
}

export const lacerate = new Lacerate();
