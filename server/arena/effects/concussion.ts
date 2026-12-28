import { OrderType } from '@fwo/shared';
import type { BaseActionContext } from '@/arena/Constuructors/BaseAction';
import type { BaseActionContextOptions } from '@/arena/Constuructors/BaseActionContext';
import { LongMagic } from '@/arena/Constuructors/LongMagicConstructor';
import type { SuccessArgs } from '@/arena/Constuructors/types';
import type GameService from '@/arena/GameService';
import type { Player } from '@/arena/PlayersService';
import { bold, italic } from '@/utils/formatString';

/** Fixed two-round stat debuff, shared by all sources of concussion. */
class Concussion extends LongMagic {
  constructor() {
    super({
      name: 'concussion',
      displayName: 'Контузия',
      desc: 'Снижает физическую и магическую атаку цели на 2 раунда, включая текущий',
      cost: 0,
      costType: 'mp',
      baseExp: 0,
      lvl: 0,
      orderType: OrderType.Enemy,
      aoeType: 'target',
      magType: 'bad',
      chance: [100],
      effect: [],
      profList: [],
    });
  }

  /** Explicit power only: no magic chance, resource cost, proc or magic rank scaling. */
  override cast(
    initiator: Player,
    target: Player,
    game: GameService,
    options?: BaseActionContextOptions,
  ) {
    const ctx = this.createContext(initiator, target, game, {
      ...options,
      duration: options?.duration ?? 2,
    });
    ctx.status.effect = ctx.value ?? 0;
    this.run(ctx);
    game.recordOrderResult(this.getSuccessResult(ctx));

    return ctx;
  }

  run(ctx: BaseActionContext) {
    const { target } = ctx;
    const multiplier = 1 - ctx.status.effect / 100;
    target.stats.mul('phys.attack', multiplier);
    target.stats.mul('magic.attack', multiplier);
  }

  /** Inverse of run(): undoes the attack penalty when the long-effect is removed early. */
  restore(target: Player, value: number) {
    const multiplier = 1 - value / 100;
    if (multiplier <= 0) {
      return;
    }

    target.stats.mul('phys.attack', 1 / multiplier);
    target.stats.mul('magic.attack', 1 / multiplier);
  }

  customMessage(args: SuccessArgs): string {
    return `${italic(concussion.displayName)}: ${bold(args.target.nick)}`;
  }
}

export const concussion = new Concussion();
