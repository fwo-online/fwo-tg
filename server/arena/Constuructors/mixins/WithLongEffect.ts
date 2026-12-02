import type { BaseAction, BaseActionContext } from '@/arena/Constuructors/BaseAction';
import type { BaseActionContextOptions } from '@/arena/Constuructors/BaseActionContext';
import type { SuccessArgs } from '@/arena/Constuructors/types';
import type Game from '@/arena/GameService';
import type { Player } from '@/arena/PlayersService';

export type AbstractConstructor<T = object> = abstract new (...args: any[]) => T;

export function WithLongEffect<TBase extends AbstractConstructor<BaseAction>>(Base: TBase) {
  abstract class LongEffectMixin extends Base {
    isLong = true;

    override cast(
      initiator: Player,
      target: Player,
      game: Game,
      options: BaseActionContextOptions,
    ) {
      // @ts-expect-error вызываем не base action, а magic constructor
      return super.cast(initiator, target, game, {
        duration: initiator.stats.val('spellLength'),
        ...options,
      });
    }

    override getSuccessResult(ctx: BaseActionContext): SuccessArgs {
      return {
        ...super.getSuccessResult(ctx),
        duration: ctx.duration,
      };
    }
  }

  return LongEffectMixin;
}
