import type { ActionKey } from '@/arena/ActionService';
import type { BaseActionContext } from '@/arena/Constuructors/BaseAction';
import type { BreaksMessage, FailArgs, SuccessArgs } from '@/arena/Constuructors/types';
import type GameService from '@/arena/GameService';
import type { Player } from '@/arena/PlayersService';

type BaseAffectHook = (ctx: BaseActionContext, affect: Affect) => void;
type AfterCastResultHook = (
  ctx: BaseActionContext,
  affect: Affect,
  result: DeepReadonly<FailArgs>,
) => void;
type DamageDealtHook = (ctx: BaseActionContext, affect: Affect, direct: boolean) => void;
type BaseAffectHookWithResult = (
  ctx: BaseActionContext,
  affect: Affect,
) => void | SuccessArgs | SuccessArgs[];

type BaseAffect = {
  initiator: Player;
  action: ActionKey;
  value?: number;
  proc?: number;

  onBeforeAction?: BaseAffectHookWithResult;
  onBeforeReceive?: BaseAffectHookWithResult;
  onCast?: (game: GameService, affect: Affect) => void;
  onRemove?: () => void;
  onBeforeDamageDeal?: BaseAffectHook;
  onBeforeDamageRecieve?: BaseAffectHook;
  onBeforeTakeDamage?: BaseAffectHook;
  onDamageDealt?: DamageDealtHook;
  onDamageReceived?: BaseAffectHook;
  onBeforeHealDeal?: BaseAffectHook;
  onCastFail?: (
    ctx: BaseActionContext,
    reason: SuccessArgs | SuccessArgs[] | BreaksMessage,
  ) => void | SuccessArgs | SuccessArgs[] | boolean;
  onAfterCast?: BaseAffectHook;
  onAfterCastFailed?: AfterCastResultHook;
  onAfterCastPrevented?: AfterCastResultHook;
};

export type Passive = BaseAffect & {
  type: 'passive';
};

export type Effect = BaseAffect & {
  type: 'effect';
};

export type LongEffect = BaseAffect & {
  type: 'long-effect';
  duration: number;
};

export type Affect = Passive | Effect | LongEffect;
