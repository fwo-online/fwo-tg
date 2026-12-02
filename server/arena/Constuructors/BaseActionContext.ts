import {
  type BaseAction,
  type BaseActionParams,
  BaseActionStatus,
} from '@/arena/Constuructors/BaseAction';
import type PlayerService from '@/arena/PlayersService/PlayerService';

export type BaseActionContextOptions = {
  proc?: number;
  isAffect?: boolean;
  duration?: number;
};

export class BaseActionContext {
  parentCtx?: BaseActionContext;
  private overridedTarget?: PlayerService;
  readonly proc: number;
  readonly isAffect: boolean;
  readonly duration: number;

  constructor(
    public params: BaseActionParams,
    public status: BaseActionStatus,
    readonly action: BaseAction,
    options?: BaseActionContextOptions,
  ) {
    this.isAffect = options?.isAffect ?? false;
    this.proc = options?.proc ?? 1;
    this.duration = options?.duration ?? 1;
  }

  get target() {
    return this.overridedTarget ?? this.params.target;
  }

  get initiator() {
    return this.params.initiator;
  }

  get game() {
    return this.params.game;
  }

  get rootCtx(): BaseActionContext {
    return this.parentCtx?.rootCtx ?? this;
  }

  overrideTarget(target: PlayerService) {
    this.overridedTarget = target;
  }

  addAffect(action: BaseAction, ctx = this) {
    const result = action.getSuccessResult(ctx);
    this.rootCtx.status.affects.push(result);

    return result;
  }

  clone(options?: BaseActionContextOptions) {
    return this.cloneWith(this.target, options);
  }

  cloneWith(target: PlayerService, options?: BaseActionContextOptions) {
    const clone = new BaseActionContext(
      {
        initiator: this.initiator,
        target,
        game: this.game,
      },
      new BaseActionStatus(),
      this.action,
      { proc: this.proc, isAffect: this.isAffect, duration: this.duration, ...options },
    );

    clone.parentCtx = this;

    return clone;
  }
}
