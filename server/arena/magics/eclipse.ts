import { OrderType } from '@fwo/shared';
import type { BaseActionContext } from '@/arena/Constuructors/BaseAction';
import type { MagicArgs } from '@/arena/Constuructors/MagicConstructor';
import { CommonMagic } from '../Constuructors/CommonMagicConstructor';
import CastError from '../errors/CastError';

/**
 * Затмение
 * Основное описание магии общее требовани есть в конструкторе
 */
const params = Object.freeze<MagicArgs>({
  name: 'eclipse',
  displayName: 'Затмение',
  desc: 'Погружает арену во тьму, не позволяя атаковать',
  cost: 16,
  baseExp: 80,
  costType: 'mp',
  lvl: 3,
  orderType: OrderType.Enemy,
  aoeType: 'target',
  magType: 'bad',
  chance: ['1d80+20', '1d40+60', '1d20+80'],
  profList: ['p'],
  branches: ['inquisition'],
  effect: [],
});

class Eclipse extends CommonMagic {
  run(ctx: BaseActionContext) {
    const { initiator, game } = ctx;

    game.players.alivePlayers.forEach((player) => {
      player.affects.addEffect({
        action: this.name,
        initiator,
        proc: initiator.proc,
        onBeforeDamageDeal(ctx) {
          eclipse.onBeforeDamageDeal(ctx);
        },
      });
    });
  }

  onBeforeDamageDeal(ctx: BaseActionContext) {
    if (ctx.action.actionType !== 'phys') {
      return;
    }

    const { game, initiator } = ctx;

    const effects = initiator.affects.getEffectsByAction(this.name);

    throw new CastError(
      effects.map(({ initiator }) =>
        this.getSuccessResult(this.createContext(initiator, ctx.initiator, game)),
      ),
    );
  }
}

export const eclipse = new Eclipse(params);
