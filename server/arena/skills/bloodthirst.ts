import { OrderType } from '@fwo/shared';
import type { BaseAction, BaseActionContext } from '@/arena/Constuructors/BaseAction';
import type { Affect } from '@/arena/Constuructors/interfaces/Affect';
import { Skill } from '@/arena/Constuructors/SkillConstructor';
import type { SuccessArgs } from '@/arena/Constuructors/types';
import { effectService } from '@/arena/EffectService';
import { floatNumber } from '@/utils/floatNumber';
import { bold, italic } from '@/utils/formatString';

class Bloodthirst extends Skill {
  constructor() {
    super({
      name: 'bloodthirst',
      displayName: 'Кровожадность',
      desc: 'До конца текущего раунда физические атаки восстанавливают HP от фактически снятого у цели здоровья',
      cost: [10, 12, 14],
      costType: 'en',
      proc: 25,
      baseExp: 0,
      orderType: OrderType.Self,
      aoeType: 'target',
      chance: [75, 85, 95],
      effect: [10, 20, 25],
      profList: { w: 1 },
      bonusCost: [10, 20, 30],
      branch: 'berserker',
    });
  }

  run() {
    const { initiator } = this.params;
    initiator.affects.removeEffectsByAction(this.name);
    initiator.affects.addEffect({
      action: this.name,
      initiator,
      value: this.getEffect(initiator),
      onDamageDealt(ctx, action, affect, direct) {
        bloodthirst.onDamageDealt(ctx, action, affect, direct);
      },
    });
  }

  onDamageDealt(ctx: BaseActionContext, action: BaseAction, affect: Affect, direct: boolean) {
    if (!direct || action.actionType !== 'phys' || ctx.target === ctx.initiator) {
      return;
    }

    const hpAfter = ctx.target.stats.val('hp');
    const hpBefore = hpAfter + ctx.status.effect;
    const base = floatNumber(Math.max(0, Math.max(0, hpBefore) - Math.max(0, hpAfter)));
    const ratio = (affect.value ?? 0) / 100;
    if (base <= 0 || ratio <= 0) {
      return;
    }

    const { initiator, game } = ctx;
    const healAction = this.cloneAction();
    healAction.actionType = 'heal';
    const healCtx = healAction.createContext(initiator, initiator, game);
    healCtx.status.effect = base * ratio;

    const healed = effectService.rawHeal(healCtx);
    if (!(healed > 0)) {
      return;
    }

    ctx.addAffect(healAction, healCtx);
  }

  customMessage(args: SuccessArgs) {
    if (args.actionType === 'heal') {
      return `${italic(this.displayName)}: ${bold(args.initiator.nick)} восстановил ${args.effect} HP`;
    }
    return `${bold(args.initiator.nick)} использовал ${italic(this.displayName)}`;
  }
}

export const bloodthirst = new Bloodthirst();
