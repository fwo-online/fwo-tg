import type { BaseActionContext } from '@/arena/Constuructors/BaseActionContext';
import { PassiveSkillConstructor } from '@/arena/Constuructors/PassiveSkillConstructor';
import { stun } from '@/arena/effects';

class Consussion extends PassiveSkillConstructor {
  constructor() {
    super({
      name: 'consussion',
      displayName: 'Сотрясение',
      description: 'Шанс оглушить цель, заставляя её пропустить следующее действие',
      chance: [10, 15, 25],
      effect: [100, 100, 100],
      bonusCost: [],
      weaponTypes: ['stun'],
      actionTypes: ['phys'],
    });
  }

  run(ctx: BaseActionContext) {
    const { initiator } = ctx;

    initiator.affects.addPassive({
      action: consussion.name,
      initiator,
      value: 0,
      onDamageDealt(ctx) {
        consussion.onDamageDealt(ctx);
      },
    });
  }

  onDamageDealt(ctx: BaseActionContext) {
    if (!this.canTrigger(ctx)) {
      return;
    }

    const { initiator, target } = ctx;

    target.affects.addEffect({
      action: stun.name,
      initiator,
      onBeforeAction(ctx, affect) {
        stun.onBeforeAction(ctx, affect);
      },
    });

    ctx.addAffect(this, ctx.clone());
  }
}

export const consussion = new Consussion();
