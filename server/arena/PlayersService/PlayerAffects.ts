import type { ActionKey } from '@/arena/ActionService';
import type { BaseActionContext } from '@/arena/Constuructors/BaseAction';
import type { Affect, Effect, LongEffect, Passive } from '@/arena/Constuructors/interfaces/Affect';
import type { BreaksMessage, FailArgs, SuccessArgs } from '@/arena/Constuructors/types';
import { isCastError } from '@/arena/errors/CastError';
import type GameService from '@/arena/GameService';
import { getStageRank } from '@/arena/stages';

export class PlayerAffects {
  #affects: Affect[] = [];

  get affects(): ReadonlyArray<Affect> {
    return this.#affects.toSorted((a, b) => getStageRank(a.action) - getStageRank(b.action));
  }

  has(affect: Affect) {
    return this.#affects.includes(affect);
  }

  addEffect<T extends Omit<Effect, 'type'>>(effect: T) {
    this.#affects.push({ ...effect, type: 'effect' });
  }

  addLongEffect<T extends Omit<LongEffect, 'type'>>(effect: T) {
    this.#affects.push({ ...effect, type: 'long-effect' });
  }

  addPassive<T extends Omit<Passive, 'type'>>(passive: T) {
    this.#affects.push({ ...passive, type: 'passive' });
  }

  removeEffectsByAction(action: ActionKey) {
    const removed: Affect[] = [];
    const kept = this.#affects.filter((effect) => {
      if (effect.action === action) {
        removed.push(effect);
        return false;
      }

      return true;
    });
    this.#affects = kept;
    removed.forEach((effect) => effect.onRemove?.());
  }

  filterAffects(predicate: (affect: Affect) => boolean) {
    const removed: Affect[] = [];
    const kept = this.#affects.filter((affect) => {
      if (predicate(affect)) {
        return true;
      }

      removed.push(affect);
      return false;
    });
    this.#affects = kept;
    removed.forEach((affect) => affect.onRemove?.());
  }

  getEffectsByAction<T extends ActionKey>(action: T) {
    return this.affects.filter((effect) => effect.action === action);
  }

  refresh() {
    this.#affects.forEach((affect) => {
      if (affect.type === 'long-effect') {
        affect.duration--;
      }
    });

    this.#affects = this.#affects.filter((affect) => {
      if (affect.type === 'long-effect') {
        return affect.duration > 0;
      }

      if (affect.type === 'effect') {
        return false;
      }

      return true;
    });
  }

  private *iterateAffects(getAffects: () => PlayerAffects = () => this) {
    const processed = new Set<Affect>();

    while (true) {
      const affects = getAffects();

      for (const affect of affects.affects) {
        if (processed.has(affect) || !affects.has(affect)) {
          continue;
        }

        processed.add(affect);
        yield affect;

        if (getAffects() !== affects) {
          break;
        }
      }

      if (getAffects() === affects) {
        return;
      }
    }
  }

  onBeforeDamageDeal(ctx: BaseActionContext) {
    for (const affect of this.iterateAffects()) {
      affect.onBeforeDamageDeal?.(ctx, affect);
    }
  }

  onBeforeDamageRecieve(ctx: BaseActionContext) {
    for (const affect of this.iterateAffects(() => ctx.target.affects)) {
      ctx.initiator.affects.withOnCastFail(
        () => affect.onBeforeDamageRecieve?.(ctx, affect),
        ctx,
        true,
      );
    }
  }

  onAfterCastFailed(ctx: BaseActionContext, result: DeepReadonly<FailArgs>) {
    for (const affect of this.iterateAffects()) {
      affect.onAfterCastFailed?.(ctx, affect, result);
    }
  }

  onAfterCastPrevented(ctx: BaseActionContext, result: DeepReadonly<FailArgs>) {
    for (const affect of this.iterateAffects()) {
      affect.onAfterCastPrevented?.(ctx, affect, result);
    }
  }

  onBeforeTakeDamage(ctx: BaseActionContext) {
    for (const affect of this.iterateAffects()) {
      affect.onBeforeTakeDamage?.(ctx, affect);
    }
  }

  onDamageReceived(ctx: BaseActionContext) {
    for (const affect of this.iterateAffects()) {
      affect.onDamageReceived?.(ctx, affect);
    }
  }

  onDamageDealt(ctx: BaseActionContext, direct: boolean) {
    for (const affect of this.iterateAffects()) {
      affect.onDamageDealt?.(ctx, affect, direct);
    }
  }

  onBeforeAction(ctx: BaseActionContext) {
    for (const affect of this.iterateAffects()) {
      this.withOnCastFail(() => affect.onBeforeAction?.(ctx, affect), ctx);
    }
  }

  onBeforeHealDeal(ctx: BaseActionContext) {
    for (const affect of this.iterateAffects()) {
      affect.onBeforeHealDeal?.(ctx, affect);
    }
  }

  onCast(game: GameService, action: ActionKey) {
    for (const affect of this.iterateAffects()) {
      if (action === affect.action) {
        affect.onCast?.(game, affect);
      }
    }
  }

  onCastFail(ctx: BaseActionContext, reason: SuccessArgs | SuccessArgs[] | BreaksMessage) {
    for (const affect of this.iterateAffects()) {
      const result = affect.onCastFail?.(ctx, reason);
      if (result) {
        return true;
      }
    }

    return false;
  }

  onAfterCast(ctx: BaseActionContext) {
    for (const affect of this.iterateAffects()) {
      affect.onAfterCast?.(ctx, affect);
    }
  }

  withOnCastFail(fn: () => void, ctx: BaseActionContext, receiverCheck = false) {
    try {
      fn();
    } catch (e) {
      if (isCastError(e)) {
        if (this.onCastFail(ctx, e.reason)) {
          return;
        }

        // Only an unhandled receiver-check escape marks the failure; recovery
        // and other wrapper paths keep the flag untouched.
        if (receiverCheck) {
          e.prevented = true;
          e.preventedBy = ctx;
        }
      }

      throw e;
    }
  }
}
