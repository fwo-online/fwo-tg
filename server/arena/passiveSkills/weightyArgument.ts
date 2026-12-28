import type { BaseActionContext } from '@/arena/Constuructors/BaseAction';
import type { Affect } from '@/arena/Constuructors/interfaces/Affect';
import { PassiveSkillConstructor } from '@/arena/Constuructors/PassiveSkillConstructor';
import type { SuccessArgs } from '@/arena/Constuructors/types';
import { concussion } from '@/arena/effects/concussion';
import { bold, italic } from '@/utils/formatString';

class WeightyArgument extends PassiveSkillConstructor {
  constructor() {
    super({
      name: 'weightyArgument',
      displayName: 'Веский аргумент',
      description:
        'Физическое попадание оружием дробящего типа с шансом накладывает Контузию на 2 раунда',
      chance: [10, 15, 20],
      effect: [10, 20, 25],
      profList: { w: 1 },
      bonusCost: [10, 20, 30],
      branches: ['guardian'],
      weaponTypes: ['stun'],
      actionTypes: ['phys'],
    });
  }

  run(ctx: BaseActionContext) {
    const { initiator } = ctx;

    initiator.affects.addPassive({
      action: this.name,
      initiator,
      value: 0,
      onDamageDealt(ctx, affect, direct) {
        weightyArgument.onDamageDealt(ctx, affect, direct);
      },
    });
  }

  onDamageDealt(ctx: BaseActionContext, _affect: Affect, _direct: boolean) {
    if (ctx.target.affects.getEffectsByAction(concussion.name).length > 0) {
      return;
    }

    if (!this.canTrigger(ctx)) {
      return;
    }

    const { initiator, target, game } = ctx;
    const value = this.getEffect(ctx);

    target.affects.addLongEffect({
      action: concussion.name,
      initiator,
      value,
      duration: 2,
      onCast(game, affect) {
        concussion.cast(initiator, target, game, {
          duration: affect.type === 'long-effect' ? affect.duration : undefined,
          proc: affect.proc,
          value: affect.value,
        });
      },
      onRemove() {
        concussion.restore(target, this.value ?? value);
      },
    });

    const added = target.affects.getEffectsByAction(concussion.name).at(-1);
    added?.onCast?.(game, added);

    ctx.addAffect(this, this.createContext(initiator, target, game, { proc: ctx.proc }));
  }

  customMessage(args: SuccessArgs) {
    return `${italic(this.displayName)}: ${bold(args.target.nick)} получает ${italic(concussion.displayName)}`;
  }
}

export const weightyArgument = new WeightyArgument();
