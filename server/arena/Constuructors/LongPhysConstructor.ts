import type { ActionKey } from '@/arena/ActionService';
import type Game from '../GameService';
import type { Player } from '../PlayersService';
import type { Affect } from './interfaces/Affect';
import { WithLongEffect } from './mixins/WithLongEffect';
import PhysConstructor from './PhysConstructor';
import type { ActionType, CustomMessage, OrderType } from './types';

export interface LongPhysArgs {
  name: ActionKey;
  displayName: string;
  desc: string;
  lvl: number;
  orderType: OrderType;
}

/**
 * Non-magic physical damage-over-time action. The tick damage and proc are
 * persisted on the long effect by its source; this constructor only applies
 * the saved value through the normal damage/resist/post-hook pipeline.
 */
export abstract class LongPhysConstructor extends WithLongEffect(PhysConstructor) {
  actionType: ActionType = 'dot';

  override cast(initiator: Player, target: Player, game: Game, affect?: Affect): void {
    this.createContext(initiator, target, game);

    try {
      this.run(initiator, target, game, affect);
      this.calculateExp();
      this.next();
    } catch (e) {
      this.handleCastError(e);
    } finally {
      this.reset();
    }
  }

  abstract run(initiator: Player, target: Player, game: Game, affect?: Affect): void;
}

export interface LongPhys extends LongPhysArgs, CustomMessage {}
