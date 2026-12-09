import { OrderType } from '@fwo/shared';
import type { BaseActionContext } from '@/arena/Constuructors/BaseAction';
import { bold, italic } from '@/utils/formatString';
import { Skill } from '../Constuructors/SkillConstructor';
import type { SuccessArgs } from '../Constuructors/types';

/**
 * 🏹 Залп стрел
 * Усиливает следующую атаку дальнего боя: лучник выпускает дополнительную стрелу по второй цели
 */
class DoubleShot extends Skill {
  lock = false;
  constructor() {
    super({
      name: 'doubleShot',
      displayName: '🏹 Залп стрел',
      desc: 'Усиливает следующую атаку дальнего боя: лучник выпускает дополнительную стрелу по второй цели',
      cost: [12, 14, 16],
      proc: 30,
      baseExp: 25,
      costType: 'en',
      orderType: OrderType.Self,
      aoeType: 'target',
      chance: [80, 85, 90],
      effect: [60, 75, 90],
      profList: { l: 2 },
      bonusCost: [10, 20, 30],
      branch: 'barrage',
      branches: ['barrage'],
      weaponTypes: ['range'],
    });
  }

  run(ctx: BaseActionContext) {
    const { initiator } = ctx;
    const arrowPercent = this.getEffect(initiator);

    initiator.affects.addEffect({
      action: this.name,
      initiator,
      value: arrowPercent,
      onDamageDealt(ctx) {
        doubleShot.onDamageDealt(ctx, this.value);
      },
    });

    ctx.status.effect = arrowPercent;
    this.calculateExp(ctx);
  }

  onDamageDealt(ctx: BaseActionContext, value: number) {
    if (this.lock || !ctx.action.isOfType('phys') || !doubleShot.checkWeapon(ctx.initiator)) {
      return;
    }

    const aliveEnemies = ctx.game.players
      .getAliveEnemies(ctx.initiator)
      .filter((player) => player.id !== ctx.target.id);

    const randomTarget = ctx.game.players.getRandom(aliveEnemies);

    if (!randomTarget) {
      return;
    }

    this.lock = true;

    try {
      const subCtx = ctx.action.cast(ctx.initiator, randomTarget, ctx.game, {
        proc: ctx.proc * (value / 100),
        isAffect: true,
      });

      subCtx.addAffect(this);

      ctx.initiator.affects.addEffect({
        action: this.name,
        initiator: ctx.initiator,
        onAfterCast() {
          ctx.game.recordOrderResult(ctx.action.getSuccessResult(subCtx));
          ctx.initiator.affects.removeEffectsByAction(this.action);
        },
      });
    } finally {
      this.lock = false;
    }
  }

  customMessage(args: SuccessArgs) {
    return `${bold(args.initiator.nick)} использовал ${italic(this.displayName)}`;
  }
}

export const doubleShot = new DoubleShot();
export default doubleShot;
