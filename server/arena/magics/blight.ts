import { EffectType, OrderType } from '@fwo/shared';
import type { BaseActionContext } from '@/arena/Constuructors/BaseActionContext';
import { CommonMagic } from '@/arena/Constuructors/CommonMagicConstructor';
import type { DmgMagicArgs } from '@/arena/Constuructors/DmgMagicConstructor';
import type { SuccessArgs } from '@/arena/Constuructors/types';
import { effectService } from '@/arena/EffectService';
import { bold, italic } from '@/utils/formatString';
import { LongDmgMagic } from '../Constuructors/LongDmgMagicConstructor';

/**
 * Истощение
 * Основное описание магии общее требовани есть в конструкторе
 */
const params = Object.freeze<DmgMagicArgs>({
  name: 'blight',
  displayName: 'Истощение',
  desc: 'Истощает цель, заставляя ей терять жизни.',
  cost: 14,
  baseExp: 8,
  costType: 'mp',
  lvl: 4,
  orderType: OrderType.Enemy,
  aoeType: 'target',
  magType: 'bad',
  chance: [92, 94, 95],
  effect: ['1d10+5', '1d10+10', '1d10+15'],
  dmgType: EffectType.Physical,
  profList: ['m'],
  branches: ['darkness', 'arcana'],
});

class Blight extends CommonMagic {
  run(ctx: BaseActionContext) {
    const { initiator, target, proc } = ctx;

    target.affects.addLongEffect({
      action: this.name,
      duration: initiator.stats.val('spellLength'),
      proc,
      initiator,
      onCast(game) {
        blightEffect.cast(initiator, target, game, { proc: this.proc, duration: this.duration });
      },
    });
  }
}

class BlightEffect extends LongDmgMagic {
  run(ctx: BaseActionContext) {
    const { target } = ctx;
    const hp = target.stats.val('hp');
    const effectVal = this.effectVal(ctx);
    ctx.status.effect = hp * (effectVal / 100);
    effectService.damage(ctx);
  }

  customMessage(args: SuccessArgs): string {
    return `${bold(args.target.nick)} ${italic`истощён`} ${args.initiator.nick} и теряет ${args.effect} здоровья`;
  }
}

export const blightEffect = new BlightEffect(params);
export const blight = new Blight(params);
