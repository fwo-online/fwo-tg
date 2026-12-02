import type { BaseActionContext } from '@/arena/Constuructors/BaseAction';
import { PassiveSkillConstructor } from '@/arena/Constuructors/PassiveSkillConstructor';
import { markedShot } from '@/arena/passiveSkills/markedShot';

class HuntersMark extends PassiveSkillConstructor {
  weaponTypes = ['range'];

  constructor() {
    super({
      name: 'huntersMark',
      displayName: '🎯 Метка охотника',
      description: 'Атака по цели имеет шанс пометить цель, следующая атака наносит больше урона',
      chance: [33, 50, 75],
      effect: [10, 20, 30],
      profList: { l: 1 },
      bonusCost: [10, 20, 30],
      branch: 'marksman',
      branches: ['marksman', 'scout'],
      weaponTypes: ['range'],
      actionTypes: ['phys'],
    });
  }

  run(ctx: BaseActionContext) {
    const { initiator } = ctx;

    initiator.affects.addPassive({
      action: huntersMark.name,
      initiator,
      value: 0,
      onDamageDealt(ctx) {
        huntersMark.onDamageDealt(ctx);
      },
    });
  }

  onDamageDealt(ctx: BaseActionContext) {
    const { initiator, target } = ctx;

    if (this.canTrigger(ctx)) {
      target.affects.addLongEffect({
        action: this.name,
        proc: initiator.proc,
        duration: 2,
        initiator,
        value: this.getEffect(ctx),
        onBeforeDamageRecieve(ctx, affect) {
          initiator.proc = this.proc;
          markedShot.onBeforeDamageRecieve(ctx, affect);
        },
      });

      ctx.addAffect(this, ctx.clone());
    }
  }
}

export const huntersMark = new HuntersMark();
