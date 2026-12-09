import { OrderType } from '@fwo/shared';
import type { Affect } from '@/arena/Constuructors/interfaces/Affect';
import { LongPhysConstructor } from '@/arena/Constuructors/LongPhysConstructor';
import type { SuccessArgs } from '@/arena/Constuructors/types';
import { effectService } from '@/arena/EffectService';
import { floatNumber } from '@/utils/floatNumber';
import { bold, italic } from '@/utils/formatString';
import type Game from '../GameService';
import type { Player } from '../PlayersService';

class Bleeding extends LongPhysConstructor {
  constructor() {
    super({
      name: 'bleeding',
      displayName: '🩸Кровотечение',
      desc: 'Кровотечение наносит урон в течение нескольких ходов',
      lvl: 4,
      orderType: OrderType.Any,
    });
  }

  run(_initiator: Player, _target: Player, _game: Game, affect?: Affect): void {
    const value = affect?.value ?? 0;
    const proc = affect?.proc ?? 1;
    this.status.effect = floatNumber(value * proc);

    effectService.damage(this.context, this);
  }

  customMessage(args: SuccessArgs): string {
    return `${bold(args.initiator.nick)} вызвал эффект ${italic(this.displayName)} на ${bold(args.target.nick)}, нанеся ${args.effect} урона`;
  }
}

export const bleeding = new Bleeding();
