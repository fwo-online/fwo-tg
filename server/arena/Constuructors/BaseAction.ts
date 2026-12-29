import type { ActionType, EffectType, OrderType } from '@fwo/shared';
import { sum } from 'es-toolkit';
import type { ActionKey } from '@/arena/ActionService';
import {
  BaseActionContext,
  type BaseActionContextOptions,
} from '@/arena/Constuructors/BaseActionContext';
import CastError from '@/arena/errors/CastError';
import type GameService from '@/arena/GameService';
import type { Player } from '@/arena/PlayersService';
import { normalizeToArray } from '@/utils/array';
import { floatNumber } from '@/utils/floatNumber';
import type { BreaksMessage, ExpArr, FailArgs, SuccessArgs } from './types';

export type { BaseActionContext } from '@/arena/Constuructors/BaseActionContext';

export type BaseActionParams = {
  initiator: Player;
  target: Player;
  game: GameService;
};

export class BaseActionStatus {
  effect = 0;
  exp = 0;
  expArr: ExpArr = [];
  affects: SuccessArgs[] = [];
  #effectParts: Partial<Record<EffectType, number>> = {};

  setEffectPart(effectType: EffectType, value: number) {
    this.#effectParts = {
      ...this.#effectParts,
      [effectType]: value,
    };
    this.effect = sum(Object.values(this.#effectParts));
  }

  addEffectPart(effectType: EffectType, value: number) {
    const current = this.#effectParts[effectType] ?? 0;
    this.setEffectPart(effectType, floatNumber(current + value));
  }

  mulEffectPart(effectType: EffectType, multiplier: number) {
    const current = this.#effectParts[effectType] ?? 0;
    this.setEffectPart(effectType, floatNumber(current * multiplier));
  }

  mulEffect(multiplier: number) {
    const entries = Object.entries(this.#effectParts) as [EffectType, number][];
    if (entries.length > 0) {
      for (const [type, val] of entries) {
        if (val) {
          this.setEffectPart(type, floatNumber(val * multiplier));
        }
      }
    } else {
      this.effect = floatNumber(this.effect * multiplier);
    }
  }

  get effectParts() {
    return this.#effectParts;
  }
}

export abstract class BaseAction {
  name!: ActionKey;
  displayName!: string;
  orderType!: OrderType;
  actionType!: ActionType;
  effectType?: EffectType;

  abstract cast(
    initiator: Player,
    target: Player,
    game: GameService,
    options?: BaseActionContextOptions,
  ): BaseActionContext;

  abstract run(context: BaseActionContext): void;

  createContext(
    initiator: Player,
    target: Player,
    game: GameService,
    options?: BaseActionContextOptions,
  ) {
    return new BaseActionContext(
      { initiator, target, game },
      new BaseActionStatus(),
      this,
      options,
    );
  }

  getFailResult(
    reason: BreaksMessage | SuccessArgs | SuccessArgs[],
    ctx: BaseActionContext,
  ): FailArgs {
    return {
      actionType: this.actionType,
      reason,
      action: this.displayName,
      initiator: ctx.initiator,
      target: ctx.target,
      affects: [...ctx.rootCtx.status.affects],
    };
  }

  getSuccessResult({ initiator, target, status }: BaseActionContext): SuccessArgs {
    return {
      exp: status.exp,
      action: this.displayName,
      actionType: this.actionType,
      target,
      initiator,
      effect: floatNumber(status.effect),
      hp: target.stats.val('hp'),
      effectType: this.effectType,
      orderType: this.orderType,
      expArr: status.expArr,
      affects: status.affects,
      effectParts: status.effectParts,
      // @ts-expect-error todo вынести кастомные сообщения в отдельный сервис
      msg: this.customMessage?.bind(this),
    };
  }

  giveExp(result: BreaksMessage | SuccessArgs | SuccessArgs[]) {
    if (typeof result === 'string') {
      return;
    }

    normalizeToArray(result).forEach((value) => {
      value.initiator.stats.up('exp', value.exp);

      value.expArr.forEach((arr) => {
        arr.initiator.stats.up('exp', arr.exp || 0);
      });
    });
  }

  handleCastError(ctx: BaseActionContext, error: unknown) {
    if (error instanceof CastError) {
      const result = this.getFailResult(error.reason, ctx);
      this.giveExp(result.reason);

      ctx.game.recordOrderResult(result);

      // Order: original action initiator, then the actual recipient whose
      // receiver check prevented the action.
      ctx.initiator.affects.onAfterCastFailed(ctx, result);

      if (error.prevented && error.preventedBy === ctx) {
        result.target.affects.onAfterCastPrevented(ctx, result);
      }
    } else {
      console.error(error);
    }
  }

  next(ctx: BaseActionContext): void {
    const result = this.getSuccessResult(ctx);
    this.giveExp(result);

    if (!ctx.isAffect) {
      ctx.game.recordOrderResult(result);
    }

    ctx.initiator.affects.onAfterCast(ctx);
  }

  onBeforeRun(ctx: BaseActionContext) {
    ctx.initiator.affects.onBeforeAction(ctx);
  }

  isOfType(...args: ActionType[]) {
    return args.includes(this.actionType);
  }
}
