import { OrderType } from '@fwo/shared';
import { clamp } from 'es-toolkit';
import type { BaseActionContext } from '@/arena/Constuructors/BaseActionContext';
import { Magic, type MagicArgs } from '@/arena/Constuructors/MagicConstructor';
import { LongMagic } from '../Constuructors/LongMagicConstructor';
import { findByTarget, isPhysicalDamageResult } from '../Constuructors/utils';

const minProtect = 5;
const maxProtect = 20;

const params = Object.freeze<MagicArgs>({
  name: 'dustShield',
  displayName: 'Щит праха',
  desc: `Щит из праха повышает защиту кастера на величину, результат деления количества повреждений предыдущего раунда на количество атакеров, но не больше ${maxProtect} и не меньше ${minProtect}.`,
  cost: 14,
  baseExp: 2,
  costType: 'mp',
  lvl: 4,
  orderType: OrderType.Self,
  aoeType: 'target',
  magType: 'good',
  chance: [90, 96, 98],
  profList: ['m'],
  branches: ['arcana'],
  effect: ['1d3', '1d5', '1d7'],
});

class DustShield extends Magic {
  run(ctx: BaseActionContext): void {
    const { target, initiator } = ctx;

    target.affects.addLongEffect({
      action: this.name,
      duration: initiator.stats.val('spellLength'),
      proc: ctx.proc,
      initiator,
      onCast(game) {
        dustShieldEffect.cast(initiator, target, game, {
          duration: this.duration,
          proc: this.proc,
        });
      },
    });
  }

  getEffectExp(_ctx: BaseActionContext, effect: number, baseExp = 0): number {
    return Math.round(baseExp * effect);
  }
}

class DustShieldEffect extends LongMagic {
  run(ctx: BaseActionContext): void {
    const protect = this.calculateProtect(ctx);

    ctx.target.stats.up('phys.defence', clamp(protect, minProtect, maxProtect));
  }

  getEffectExp(_ctx: BaseActionContext, effect: number, baseExp = 0): number {
    return Math.round(baseExp * effect);
  }

  calculateProtect(ctx: BaseActionContext): number {
    const effect = this.effectVal(ctx);

    const results = ctx.game.getLastRoundResults();
    const physicalDamageResults = results
      .filter(isPhysicalDamageResult)
      .filter(findByTarget(ctx.target.nick));

    const damageTaken = physicalDamageResults.reduce((sum, { effect }) => sum + effect, 0);
    if (damageTaken) {
      return effect + damageTaken / physicalDamageResults.length || 0;
    }

    return effect;
  }
}

export const dustShieldEffect = new DustShieldEffect(params);
export const dustShield = new DustShield(params);
