import {
  type BaseAction,
  type BaseActionParams,
  BaseActionStatus,
} from '@/arena/Constuructors/BaseAction';
import type PlayerService from '@/arena/PlayersService/PlayerService';

export class BaseActionContext {
  parentCtx?: BaseActionContext;
  private overridedTarget?: PlayerService;

  constructor(
    public params: BaseActionParams,
    public status: BaseActionStatus,
    readonly action: BaseAction,
  ) {
    this.params = params;
    this.status = status;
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

  clone() {
    return this.cloneWith(this.target);
  }

  cloneWith(target: PlayerService) {
    const clone = new BaseActionContext(
      {
        initiator: this.initiator,
        target,
        game: this.game,
      },
      new BaseActionStatus(),
      this.action,
    );

    clone.parentCtx = this;

    return clone;
  }
}
