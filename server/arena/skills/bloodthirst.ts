import { OrderType } from '@fwo/shared';
import { BaseAction, type BaseActionContext } from '@/arena/Constuructors/BaseAction';
import type { BaseActionContextOptions } from '@/arena/Constuructors/BaseActionContext';
import type { Affect } from '@/arena/Constuructors/interfaces/Affect';
import { Skill } from '@/arena/Constuructors/SkillConstructor';
import type { ActionType, SuccessArgs } from '@/arena/Constuructors/types';
import { effectService } from '@/arena/EffectService';
import type GameService from '@/arena/GameService';
import type { Player } from '@/arena/PlayersService';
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
      branches: ['berserker'],
    });
  }

  run(ctx: BaseActionContext) {
    const { initiator } = ctx;
    initiator.affects.removeEffectsByAction(this.name);
    initiator.affects.addEffect({
      action: this.name,
      initiator,
      value: this.getEffect(initiator),
      onDamageDealt(ctx, affect, direct) {
        bloodthirst.onDamageDealt(ctx, affect, direct);
      },
    });
  }

  onDamageDealt(ctx: BaseActionContext, affect: Affect, direct: boolean) {
    if (!direct || ctx.action.actionType !== 'phys' || ctx.target === ctx.initiator) {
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
    const healCtx = bloodthirstHeal.createContext(initiator, initiator, game);
    healCtx.status.effect = base * ratio;

    const healed = effectService.rawHeal(healCtx);
    if (!(healed > 0)) {
      return;
    }

    ctx.addAffect(bloodthirstHeal, healCtx);
  }

  customMessage(args: SuccessArgs) {
    return `${bold(args.initiator.nick)} использовал ${italic(this.displayName)}`;
  }
}

class BloodthirstHeal extends BaseAction {
  name = 'bloodthirst' as const;
  displayName = 'Кровожадность';
  orderType = OrderType.Self;
  actionType: ActionType = 'heal';

  override cast(
    _initiator: Player,
    _target: Player,
    _game: GameService,
    _options?: BaseActionContextOptions,
  ): never {
    throw new Error('Bloodthirst heal entries are created through EffectService.rawHeal');
  }

  override run(_ctx: BaseActionContext): void {
    // Entries are created through EffectService.rawHeal.
  }

  customMessage(args: SuccessArgs) {
    return `${italic(this.displayName)}: ${bold(args.initiator.nick)} восстановил ${args.effect} HP`;
  }
}

const bloodthirstHeal = new BloodthirstHeal();

export const bloodthirst = new Bloodthirst();
