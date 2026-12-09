import { attack } from '@/arena/actions';
import type { BaseActionContext } from '@/arena/Constuructors/BaseAction';
import { PassiveSkillConstructor } from '@/arena/Constuructors/PassiveSkillConstructor';
import type { SuccessArgs } from '@/arena/Constuructors/types';
import { effectService } from '@/arena/EffectService';
import type GameService from '@/arena/GameService';
import { formatExp } from '@/arena/LogService/utils/format-exp';
import MiscService from '@/arena/MiscService';
import type { Player } from '@/arena/PlayersService';
import { floatNumber } from '@/utils/floatNumber';
import { italic } from '@/utils/formatString';

class Ricochet extends PassiveSkillConstructor {
  private lock = false;

  constructor() {
    super({
      name: 'ricochet',
      displayName: '🏹 Рикошет',
      description:
        'Выстрел из оружия дальнего боя имеет шанс отскочить в дополнительную цель. С каждым последующим отскоком шанс и урон снижаются',
      profList: { l: 1 },
      chance: [15, 20, 25, 30, 40, 50],
      effect: [20, 30, 40, 50, 60, 70],
      bonusCost: [10, 20, 30, 40, 60, 80],
      branch: 'barrage',
      branches: ['barrage', 'marksman'],
      weaponTypes: ['range'],
      actionTypes: ['phys'],
    });
  }

  run(ctx: BaseActionContext) {
    const { initiator } = ctx;

    initiator.affects.addPassive({
      action: this.name,
      initiator,
      value: 0,
      onDamageDealt(ctx) {
        ricochet.onDamageDealt(ctx);
      },
    });
  }

  private getNextTarget(game: GameService, initiator: Player, visitedTargetIds: Set<string>) {
    const aliveEnemies = game.players
      .getAliveEnemies(initiator)
      .filter((enemy) => !visitedTargetIds.has(enemy.id));

    if (aliveEnemies.length) {
      return game.players.getRandom(aliveEnemies);
    }
  }

  onDamageDealt(ctx: BaseActionContext) {
    if (this.lock || !this.canTrigger(ctx) || !ctx.action.effectType) {
      return;
    }

    const context = ctx.clone();
    const { initiator, target, game } = context;

    const visitedTargetIds = new Set<string>([target.id]);
    let currentDamage = ctx.status.effect;
    let currentChance = this.getChance(context);
    const effectMultiplier = this.getEffect(context) / 100;

    try {
      this.lock = true;

      do {
        const nextTarget = this.getNextTarget(game, initiator, visitedTargetIds);
        if (!nextTarget) {
          break;
        }

        visitedTargetIds.add(nextTarget.id);

        const bounceDamage = floatNumber(currentDamage * effectMultiplier);
        if (bounceDamage <= 0) {
          break;
        }

        const bounceCtx = ctx.cloneWith(nextTarget);
        bounceCtx.status.setEffectPart(ctx.action.effectType, bounceDamage);

        const val = effectService.rawDamage(bounceCtx);
        bounceCtx.status.exp = attack.getEffectExp(bounceCtx, val);

        ctx.status.expArr.push({
          initiator: ctx.initiator,
          target: bounceCtx.target,
          exp: bounceCtx.status.exp,
          hp: bounceCtx.target.stats.val('hp'),
          val,
          reason: this.displayName,
        });

        currentDamage = bounceDamage;
        currentChance = Math.round(currentChance * 0.5);
      } while (MiscService.rndm('1d100') <= currentChance);
    } finally {
      this.lock = false;
    }
  }

  customMessage(args: SuccessArgs) {
    return `${italic(args.action)} ${formatExp({
      ...args,
      actionType: 'phys',
    })}`;
  }
}

export const ricochet = new Ricochet();
