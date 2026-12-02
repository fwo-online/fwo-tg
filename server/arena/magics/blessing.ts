import { OrderType } from '@fwo/shared';
import type { BaseActionContext } from '@/arena/Constuructors/BaseActionContext';
import { LongMagic } from '@/arena/Constuructors/LongMagicConstructor';
import type { MagicArgs } from '@/arena/Constuructors/MagicConstructor';
import { bold } from '@/utils/formatString';
import { CommonMagic } from '../Constuructors/CommonMagicConstructor';
import type { SuccessArgs } from '../Constuructors/types';

const longLevel = 3;

/**
 * Благословение
 * Основное описание магии общее требовани есть в конструкторе
 */
const params = Object.freeze<MagicArgs>({
  name: 'blessing',
  displayName: 'Благословение',
  desc: `Благословляет цель увеличивая её физические параметры. На ${longLevel} уровне становится длительной, увеличивая параметры цели в течение нескольких ходов`,
  cost: 3,
  baseExp: 8,
  costType: 'mp',
  lvl: 1,
  orderType: OrderType.All,
  aoeType: 'target',
  magType: 'good',
  chance: [100, 100, 100],
  effect: ['1d4+2', '1d3+3', '1d2+4'],
  profList: ['p'],
  branches: ['protection'],
});

class Blessing extends CommonMagic {
  run(ctx: BaseActionContext) {
    const { initiator, target, game } = ctx;
    const magicLvl = initiator.getMagicLevel(this.name);

    if (magicLvl >= longLevel) {
      target.affects.addLongEffect({
        action: this.name,
        duration: initiator.stats.val('spellLength'),
        proc: ctx.proc,
        initiator,
        onCast(game) {
          blessingEffect.cast(initiator, target, game, {
            duration: this.duration,
            proc: this.proc,
          });
        },
      });
    } else {
      blessingEffect.cast(initiator, target, game, { proc: ctx.proc });
    }
  }
}

class BlessingEffect extends LongMagic {
  run(ctx: BaseActionContext) {
    const { target } = ctx;
    const value = this.effectVal(ctx);
    target.stats.up('phys.attack', value);
    target.stats.up('phys.defence', value);
  }

  customMessage({ effect, initiator, target }: SuccessArgs) {
    const effectStr = effect?.toString() || '';
    return `${bold(initiator.nick)} благословляет ${bold(target.nick)}, увеличивая его атаку и защиту на ${bold(effectStr)}`;
  }
}

export const blessingEffect = new BlessingEffect(params);
export const blessing = new Blessing(params);
