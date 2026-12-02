import { EffectType, OrderType } from '@fwo/shared';
import type { BaseActionContext } from '@/arena/Constuructors/BaseAction';
import { CommonMagic } from '@/arena/Constuructors/CommonMagicConstructor';
import type { DmgMagicArgs } from '@/arena/Constuructors/DmgMagicConstructor';
import { LongDmgMagic } from '@/arena/Constuructors/LongDmgMagicConstructor';
import { effectService } from '@/arena/EffectService';
import type { Affect } from '../Constuructors/interfaces/Affect';

/**
 * Световой щит
 * Основное описание магии общее требование есть в конструкторе
 */
const params = Object.freeze<DmgMagicArgs>({
  name: 'lightShield',
  displayName: 'Световой щит',
  desc: 'Возвращает часть физического урона в виде чистого, атакующему цель под действием щита',
  cost: 3,
  baseExp: 8,
  costType: 'mp',
  lvl: 4,
  orderType: OrderType.Team,
  aoeType: 'target',
  magType: 'good',
  chance: ['1d80+20', '1d40+60', '1d20+80'],
  effect: ['1d1+10', '1d1+20', '1d1+30'],
  profList: ['m'],
  branches: ['arcana'],
  dmgType: EffectType.Clear,
});

class LightShield extends CommonMagic {
  run(ctx: BaseActionContext) {
    const { initiator, target, proc } = ctx;

    target.affects.addLongEffect({
      action: this.name,
      duration: initiator.stats.val('spellLength'),
      initiator,
      proc,
      onDamageReceived(ctx, affect) {
        return lightShieldEffect.onDamageReceived(ctx, affect);
      },
    });
  }
}

class LightShieldEffect extends LongDmgMagic {
  onDamageReceived(ctx: BaseActionContext, affect: Affect) {
    if (ctx.action.effectType !== EffectType.Physical) {
      return;
    }

    const proc = ctx.status.effect * (affect.proc ?? 1) * 0.01;
    const context = this.createContext(affect.initiator, ctx.initiator, ctx.game, {
      proc,
      isAffect: true,
    });

    this.run(context);
    this.calculateExp(context);
    this.next(context);

    ctx.addAffect(this, context);
  }

  run(ctx: BaseActionContext) {
    ctx.status.effect = this.effectVal(ctx);
    effectService.damage(ctx);
  }
}

export const lightShield = new LightShield({
  ...params,
  baseExp: 6,
});

export const lightShieldEffect = new LightShieldEffect(params);
