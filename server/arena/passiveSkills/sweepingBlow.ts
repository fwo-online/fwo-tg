import { attack } from '@/arena/actions';
import type { BaseAction, BaseActionContext } from '@/arena/Constuructors/BaseAction';
import { PassiveSkillConstructor } from '@/arena/Constuructors/PassiveSkillConstructor';
import type { SuccessArgs } from '@/arena/Constuructors/types';
import { effectService } from '@/arena/EffectService';
import { formatExp } from '@/arena/LogService/utils/format-exp';
import { italic } from '@/utils/formatString';

class SweepingBlow extends PassiveSkillConstructor {
  constructor() {
    super({
      name: 'sweepingBlow',
      displayName: '💥 Размашистый удар',
      description: 'Атака рубящим оружием имеет шанс нанести 15/20/25% урона случайному врагу',
      chance: [10, 15, 20],
      effect: [15, 20, 25],
      profList: { w: 1 },
      bonusCost: [10, 20, 30],
      branch: 'berserker',
      weaponTypes: ['chop'],
      actionTypes: ['phys'],
    });
  }

  run() {
    const { initiator } = this.params;

    initiator.affects.addPassive({
      action: this.name,
      initiator,
      value: 0,
      onDamageDealt(ctx, action, _affect, direct) {
        sweepingBlow.onDamageDealt(ctx, action, direct);
      },
    });
  }

  private getRandomTarget(ctx: BaseActionContext) {
    const randomTargetAllies = ctx.game.players.getAliveAllies(ctx.target);

    if (randomTargetAllies.length) {
      return ctx.game.players.getRandom(randomTargetAllies);
    }

    const randomEnemies = ctx.game.players
      .getAliveEnemies(ctx.initiator)
      .filter((enemy) => enemy.id !== ctx.target.id);

    if (randomEnemies.length) {
      return ctx.game.players.getRandom(randomEnemies);
    }
  }

  onDamageDealt(ctx: BaseActionContext, action: BaseAction, direct: boolean) {
    // Только обычный прямой физический удар: вложенный raw-сплеш приходит с
    // direct: false. Успешный нулевой урон также считается попаданием.
    if (!direct) {
      return;
    }

    if (!this.canTrigger(ctx, action)) {
      return;
    }

    const randomTarget = this.getRandomTarget(ctx);

    if (!randomTarget) {
      return;
    }

    const splashCtx = ctx.cloneWith(randomTarget);

    const effect = this.getEffect(splashCtx);
    splashCtx.status.effect = ctx.status.effect * (effect / 100);

    const val = effectService.rawDamage(splashCtx, action);
    // @todo убрать костыль с атакой после выноса exp в отдельный сервис
    splashCtx.status.exp = attack.getEffectExp(splashCtx, val);
    const result = splashCtx.addAffect(this, splashCtx);
    attack.giveExp(result);
  }

  customMessage(args: SuccessArgs) {
    return `${italic(args.action)} ${formatExp({
      ...args,
      actionType: 'phys',
    })}`;
  }
}

export const sweepingBlow = new SweepingBlow();
