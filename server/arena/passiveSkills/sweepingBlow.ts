import { EffectType } from '@fwo/shared';
import { attack } from '@/arena/actions';
import type { BaseActionContext } from '@/arena/Constuructors/BaseAction';
import { PassiveSkillConstructor } from '@/arena/Constuructors/PassiveSkillConstructor';
import type { SuccessArgs } from '@/arena/Constuructors/types';
import { effectService } from '@/arena/EffectService';
import { formatExp } from '@/arena/LogService/utils/format-exp';
import { italic } from '@/utils/formatString';

class SweepingBlow extends PassiveSkillConstructor {
  private lock = false;

  constructor() {
    super({
      name: 'sweepingBlow',
      displayName: '💥 Размашистый удар',
      description: 'Атака по цели имеет шанс нанести урон другой цели',
      chance: [10, 25, 50],
      effect: [25, 50, 75],
      profList: { w: 1 },
      bonusCost: [10, 20, 30],
      branches: ['berserker'],
      weaponTypes: ['cut'],
      actionTypes: ['phys'],
    });
    this.effectType = EffectType.Physical;
  }

  run(ctx: BaseActionContext) {
    const { initiator } = ctx;

    initiator.affects.addPassive({
      action: this.name,
      initiator,
      value: 0,
      onDamageDealt(ctx) {
        sweepingBlow.onDamageDealt(ctx);
      },
    });
  }

  private getRandomTarget(ctx: BaseActionContext) {
    const randomTargetAllies = ctx.game.players.getAliveAllies(ctx.target);

    if (randomTargetAllies.length) {
      return ctx.game.players.getRandom(randomTargetAllies);
    }

    const randomEnemies = ctx.game.players
      .getAliveEnemies(ctx.initiator)
      .filter((enemy) => enemy.id !== ctx.target.id);

    if (randomEnemies.length) {
      return ctx.game.players.getRandom(randomEnemies);
    }
  }

  onDamageDealt(ctx: BaseActionContext) {
    // Предотвращаем циклический onDamageDealt
    if (this.lock) {
      return;
    }

    if (!this.canTrigger(ctx)) {
      return;
    }

    const randomTarget = this.getRandomTarget(ctx);

    if (!randomTarget) {
      return;
    }

    const context = ctx.cloneWith(randomTarget);

    const effect = this.getEffect(context);
    context.status.effect = ctx.status.effect * (effect / 100);

    try {
      this.lock = true;
      const val = effectService.rawDamage(context);
      // @todo убрать костыль с атакой после выноса exp в отдельный сервис
      context.status.exp = attack.getEffectExp(context, val);
      const result = ctx.addAffect(this, context);
      attack.giveExp(result);
    } finally {
      this.lock = false;
    }
  }

  customMessage(args: SuccessArgs) {
    return `${italic(args.action)} ${formatExp({
      ...args,
      actionType: 'phys',
    })}`;
  }
}

export const sweepingBlow = new SweepingBlow();
