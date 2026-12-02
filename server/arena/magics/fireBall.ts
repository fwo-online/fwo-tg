import { EffectType, OrderType } from '@fwo/shared';
import { shuffle } from 'es-toolkit';
import { times } from 'es-toolkit/compat';
import type { BaseActionContext } from '@/arena/Constuructors/BaseActionContext';
import { effectService } from '@/arena/EffectService';
import { AoeDmgMagic } from '../Constuructors/AoeDmgMagicConstructor';
import MiscService from '../MiscService';
import type { Player } from '../PlayersService';

class FireBall extends AoeDmgMagic {
  bounces = 4;
  aoeEffect = '1d2';

  constructor() {
    super({
      name: 'fireBall',
      displayName: 'Огненный шар',
      desc: 'Огненный шар',
      cost: 24,
      baseExp: 10,
      costType: 'mp',
      lvl: 5,
      orderType: OrderType.Enemy,
      aoeType: 'team',
      magType: 'bad',
      chance: [95, 95, 95],
      effect: ['1d3+5', '1d3+6', '1d3+7'],
      dmgType: EffectType.Fire,
      profList: ['m'],
      branches: ['elements'],
    });
  }

  getTargets(ctx: BaseActionContext): Player[] {
    const { target, game } = ctx;

    if (!target.clan) {
      return [target];
    }

    const targetAllies = shuffle(game.players.getAliveAllies(target));

    if (!targetAllies.length) {
      return [target];
    }

    return targetAllies;
  }

  run(ctx: BaseActionContext): void {
    const { initiator } = ctx;
    ctx.status.effect = this.effectVal(ctx);
    effectService.damage(ctx);

    const targets = this.getTargets(ctx);

    times(this.bounces).forEach((value) => {
      const target = targets[value % targets.length];
      const context = ctx.cloneWith(target);
      context.status.effect = this.aoeEffectVal(context);

      const val = effectService.rawDamage(context);

      ctx.status.expArr.push({
        initiator,
        target,
        val,
        hp: target.stats.val('hp'),
      });
    });
  }

  aoeEffectVal(ctx: BaseActionContext): number {
    const effect = MiscService.dice(this.aoeEffect) * ctx.initiator.proc;
    return this.modifyEffect(effect, ctx);
  }
}

export default new FireBall();
