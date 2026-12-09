import type { ActionType, EffectType, OrderType } from '@fwo/shared';
import { sum } from 'es-toolkit';
import type { ActionKey } from '@/arena/ActionService';
import { BaseActionContext } from '@/arena/Constuructors/BaseActionContext';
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

  constructor() {
    this.reset();
  }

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

  getPartOrEffect(part: EffectType): number {
    if (Object.keys(this.#effectParts).length > 0) {
      return this.#effectParts[part] ?? 0;
    }

    return this.effect;
  }

  reset() {
    this.effect = 0;
    this.exp = 0;
    this.expArr = [];
    this.affects = [];
    this.#effectParts = {};
  }
}

export abstract class BaseAction {
  name!: ActionKey;
  displayName!: string;
  orderType!: OrderType;
  actionType!: ActionType;
  effectType?: EffectType;

  context!: BaseActionContext = {};
  isAffect = false;

  abstract cast(initiator: Player, target: Player, game: GameService): void;

  abstract run(initiator: Player, target: Player, game: GameService): void;

  cloneAction(): this {
    return Object.assign(Object.create(Object.getPrototypeOf(this)), this);
  }

  createContext(initiator: Player, target: Player, game: GameService) {
    this.context = new BaseActionContext({ initiator, target, game }, new BaseActionStatus());
    return this.context;
  }

  get params() {
    return this.context.params;
  }

  get status() {
    return this.context.status;
  }

  reset() {
    this.context.reset?.();
  }

  getFailResult(
    reason: BreaksMessage | SuccessArgs | SuccessArgs[],
    params: BaseActionParams = this.context,
  ): FailArgs {
    return {
      actionType: this.actionType,
      reason,
      action: this.displayName,
      initiator: params.initiator,
      target: params.target,
      affects: [...this.context.rootCtx.status.affects],
    };
  }

  getSuccessResult({ initiator, target, status } = this.context): SuccessArgs {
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

  handleCastError(error: unknown) {
    if (error instanceof CastError) {
      // Keep the original context local: notification hooks may start nested
      // casts, and the parent result must still use this action's own context.
      const ctx = this.context;
      const result = this.getFailResult(error.reason, ctx);
      this.giveExp(result.reason);
      ctx.game.recordOrderResult(result);

      // Order: original action initiator, then the actual recipient whose
      // receiver check prevented the action (e.g. Help's rescuer).
      ctx.initiator.affects.onAfterCastFailed(ctx, this, result);

      if (error.prevented) {
        result.target.affects.onAfterCastPrevented(ctx, this, result);
      }
    } else {
      console.error(error);
    }
  }

  next(context = this.context): void {
    const result = this.getSuccessResult(context);
    this.giveExp(result);

    if (!this.isAffect) {
      context.game.recordOrderResult(result);
    }

    context.initiator.affects.onAfterCast(context, this);
  }

  onBeforeRun() {
    const { initiator } = this.context.params;

    initiator.affects.onBeforeAction(this.context, this);
  }

  isOfType(...args: ActionType[]) {
    return args.includes(this.actionType);
  }
}
