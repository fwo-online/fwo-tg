import { OrderType } from '@fwo/shared';
import type { BaseActionContext } from '@/arena/Constuructors/BaseAction';
import { LongMagic } from '@/arena/Constuructors/LongMagicConstructor';
import type { MagicArgs } from '@/arena/Constuructors/MagicConstructor';
import CastError from '@/arena/errors/CastError';
import { ProtectConstructor } from '../Constuructors/ProtectConstructor';

/**
 * Магическая стена
 * Основное описание магии общее требовани есть в конструкторе
 */
const params = Object.freeze<MagicArgs>({
  name: 'magicWall',
  displayName: 'Магическая стена',
  desc: 'Защищает цель, цель не может атаковать, нельзя использовать на себя',
  cost: 30,
  baseExp: 0.1,
  costType: 'mp',
  lvl: 4,
  orderType: OrderType.TeamExceptSelf,
  aoeType: 'target',
  magType: 'good',
  chance: [100, 100, 100],
  profList: ['p'],
  branches: ['protection'],
  effect: ['1d25+125', '1d50+150', '1d100+200'],
});

class MagicWall extends LongMagic {
  run(ctx: BaseActionContext): void {
    const { initiator, target } = ctx;
    const value = this.effectVal(ctx);
    target.stats.up('phys.defence', value);
    this.duration = initiator.stats.val('spellLength');

    target.affects.addLongEffect({
      action: this.name,
      initiator,
      value,
      duration: this.duration,
      proc: initiator.proc,
      onBeforeDamageRecieve(ctx) {
        initiator.proc = this.proc;
        magicWallEffect.onBeforeDamageRecieve(ctx);
      },
      onBeforeDamageDeal(ctx) {
        initiator.proc = this.proc;
        magicWall.onBeforeDamageDeal(ctx);
      },
    });
  }

  onBeforeDamageDeal(ctx: BaseActionContext) {
    if (!ctx.action.isOfType('phys')) {
      return;
    }
    const { initiator, game } = ctx;
    const effects = initiator.affects.getEffectsByAction(this.name);

    throw new CastError(
      effects.map(({ initiator: wallCaster }) =>
        this.getSuccessResult(this.createContext(wallCaster, initiator, game)),
      ),
    );
  }
}

class MagicWallEffect extends ProtectConstructor {
  name = params.name;
  displayName = params.displayName;
  orderType = params.orderType;

  run() {}
}

export const magicWall = new MagicWall(params);
export const magicWallEffect = new MagicWallEffect();
