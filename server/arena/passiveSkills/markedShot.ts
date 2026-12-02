import type { BaseActionContext } from '@/arena/Constuructors/BaseAction';
import type { Affect } from '@/arena/Constuructors/interfaces/Affect';
import { PassiveSkillConstructor } from '@/arena/Constuructors/PassiveSkillConstructor';

class MarkedShot extends PassiveSkillConstructor {
  weaponTypes = ['range'];

  constructor() {
    super({
      name: 'markedShot',
      displayName: '🏹 Выстрел по метке',
      description: 'Выстрел по метке наносит больше урона',
      chance: [],
      effect: [],
      bonusCost: [],
      actionTypes: ['phys'],
    });
  }

  run() {
    //
  }

  override checkChance() {
    return true;
  }

  override isActive() {
    return true;
  }

  onBeforeDamageRecieve(ctx: BaseActionContext, affect: Affect) {
    if (!this.canTrigger(ctx) || !ctx.action.effectType) {
      return;
    }

    if (affect.initiator !== ctx.initiator) {
      return;
    }

    ctx.status.mulEffectPart(ctx.action.effectType, 1 + (affect.value ?? 1) / 100);

    ctx.addAffect(this, ctx.clone());
  }
}

export const markedShot = new MarkedShot();
