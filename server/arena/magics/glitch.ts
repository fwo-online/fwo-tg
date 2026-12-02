import { type ActionType, OrderType } from '@fwo/shared';
import type { BaseActionContext } from '@/arena/Constuructors/BaseAction';
import type { Affect } from '@/arena/Constuructors/interfaces/Affect';
import type { MagicArgs } from '@/arena/Constuructors/MagicConstructor';
import { CommonMagic } from '../Constuructors/CommonMagicConstructor';

/**
 * Глюки
 * Основное описание магии общее требовани есть в конструкторе
 */
const params = Object.freeze<MagicArgs>({
  name: 'glitch',
  displayName: 'Глюки',
  desc: 'Глюки, вводит цель в замешательство, цель атакуют любого из игроков',
  cost: 12,
  baseExp: 80,
  costType: 'mp',
  lvl: 2,
  orderType: OrderType.All,
  aoeType: 'target',
  magType: 'bad',
  chance: ['1d80+20', '1d40+60', '1d20+80'],
  profList: ['m'],
  branches: ['arcana'],
  effect: [],
});

const actionTypes: ActionType[] = ['phys', 'dmg-magic', 'dmg-magic-long', 'aoe-dmg-magic'];

class Glitch extends CommonMagic {
  run(ctx: BaseActionContext) {
    const { initiator, target } = ctx;
    target.affects.addEffect({
      action: this.name,
      initiator,
      proc: initiator.proc,
      onBeforeDamageDeal(ctx, affect) {
        return glitch.onBeforeDamageDeal(ctx, affect);
      },
    });
  }

  onBeforeDamageDeal(ctx: BaseActionContext, affect: Affect) {
    if (!ctx.action.isOfType(...actionTypes)) {
      return;
    }

    const { initiator, target, game } = ctx;

    ctx.overrideTarget(game.players.getRandomAlive());

    console.debug(`glitch debug:: new target: ${ctx.target.nick}, old target:: ${target.nick}`);

    ctx.addAffect(this, this.createContext(affect.initiator, initiator, game));
  }
}

export const glitch = new Glitch(params);
