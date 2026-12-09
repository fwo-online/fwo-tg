import { EffectType, OrderType } from '@fwo/shared';
import { shuffle } from 'es-toolkit';
import type { BaseActionContext } from '@/arena/Constuructors/BaseActionContext';
import { effectService } from '@/arena/EffectService';
import { AoeDmgMagic } from '../Constuructors/AoeDmgMagicConstructor';

/**
 * Огненный дождь
 * Основное описание магии общее требовани есть в конструкторе
 */
class FireRain extends AoeDmgMagic {
  constructor() {
    super({
      name: 'fireRain',
      displayName: 'Огненный дождь',
      desc: 'Обрушивает на команду противника огненный дождь',
      cost: 18,
      baseExp: 8,
      costType: 'mp',
      lvl: 3,
      orderType: OrderType.Enemy,
      aoeType: 'team',
      magType: 'bad',
      chance: [92, 94, 95],
      effect: ['1d2', '1d2+2', '1d2+4'],
      dmgType: EffectType.Fire,
      profList: ['m'],
      branches: ['elements'],
    });
  }

  getTargets(ctx: BaseActionContext) {
    const { target, game } = ctx;

    return shuffle(game.players.getAliveAllies(target));
  }

  /**
   * Основная функция запуска магии
   */
  run(ctx: BaseActionContext): void {
    const { initiator } = ctx;
    ctx.status.effect = this.effectVal(ctx);
    effectService.damage(ctx);

    const targets = this.getTargets(ctx);

    targets.forEach((target) => {
      const context = ctx.cloneWith(target);
      context.status.effect = this.effectVal(context);

      const val = effectService.rawDamage(context);

      ctx.status.expArr.push({
        initiator,
        target: context.target,
        val,
        hp: context.target.stats.val('hp'),
      });
    });
  }
}

export default new FireRain();
