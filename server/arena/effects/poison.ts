import { EffectType, OrderType } from '@fwo/shared';
import type { DmgMagicArgs } from '@/arena/Constuructors/DmgMagicConstructor';
import { LongDmgMagic } from '@/arena/Constuructors/LongDmgMagicConstructor';
import type { SuccessArgs } from '@/arena/Constuructors/types';
import { effectService } from '@/arena/EffectService';
import MiscService from '@/arena/MiscService';
import { bold, italic } from '@/utils/formatString';
import type { BaseActionContext } from '@/arena/Constuructors/BaseActionContext';

/**
 * ☠️ Отравление
 * Периодический урон ядом (кислотой)
 */
const params: DmgMagicArgs = Object.freeze({
  name: 'poison',
  displayName: '☠️ Отравление',
  desc: 'Цель отравлена и получает периодический урон ядом.',
  cost: 0,
  baseExp: 8,
  costType: 'mp',
  lvl: 0,
  orderType: OrderType.Enemy,
  aoeType: 'target',
  magType: 'bad',
  chance: [100],
  effect: ['1d3'],
  dmgType: EffectType.Acid,
  profList: ['m', 'w', 'l', 'p'],
});

class Poison extends LongDmgMagic {
  override getEffectVal({ initiator }: BaseActionContext): number {
    const formula = this.effect[0];
    return MiscService.dice(formula) * (initiator.proc || 1);
  }

  run(ctx: BaseActionContext) {
    ctx.status.effect = this.effectVal(ctx);
    effectService.damage(ctx);
  }

  customMessage(args: SuccessArgs): string {
    const { initiator, target } = args;
    return `${italic(this.displayName)} (${bold(initiator.nick)}) наносит урон ядом игроку ${bold(target.nick)}`;
  }
}

export const poison = new Poison(params);
export default poison;
