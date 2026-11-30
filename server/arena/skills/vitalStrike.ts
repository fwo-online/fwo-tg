import { OrderType } from '@fwo/shared';
import type { BaseAction, BaseActionContext } from '@/arena/Constuructors/BaseAction';
import { Skill } from '@/arena/Constuructors/SkillConstructor';
import type { BreaksMessage, SuccessArgs } from '@/arena/Constuructors/types';
import { hasReasonActionType } from '@/arena/Constuructors/utils';
import MiscService from '@/arena/MiscService';
import { bold, italic } from '@/utils/formatString';

const meleeWeaponTypes = ['thrust', 'cut', 'chop', 'stun'];

class VitalStrike extends Skill {
  constructor() {
    super({
      name: 'vitalStrike',
      displayName: 'Точный выпад',
      desc: 'До конца текущего раунда следующая атака оружием ближнего боя с шансом 10/20/25% пробивает активную защиту цели.',
      cost: [10, 12, 14],
      costType: 'en',
      proc: 25,
      baseExp: 0,
      orderType: OrderType.Self,
      aoeType: 'target',
      chance: [10, 20, 25],
      effect: [0, 0, 0],
      profList: { w: 1 },
      bonusCost: [10, 20, 30],
      branch: 'duelist',
    });
  }

  override checkChance(): void {
    // Preparation is deterministic; the rank chance is rolled in onCastFail.
    return;
  }

  run() {
    const { initiator } = this.params;
    initiator.affects.removeEffectsByAction(this.name);
    initiator.affects.addEffect({
      action: this.name,
      initiator,
      onCastFail(ctx, action, reason) {
        return vitalStrike.onCastFail(ctx, action, reason);
      },
    });
  }

  onCastFail(
    ctx: BaseActionContext,
    action: BaseAction,
    reason: BreaksMessage | SuccessArgs | SuccessArgs[],
  ) {
    if (
      action.name !== 'attack' ||
      action.actionType !== 'phys' ||
      !ctx.initiator.weapon.isOfType(meleeWeaponTypes)
    ) {
      return false;
    }

    if (!hasReasonActionType(reason, 'protect')) {
      return false;
    }

    // The first actual active-protection block spends the preparation,
    // regardless of whether the pierce roll succeeds.
    ctx.initiator.affects.removeEffectsByAction(this.name);
    const pierced = MiscService.chance(this.getChance(ctx.initiator));

    if (pierced) {
      const record = ctx.addAffect(this, this.createContext(ctx.initiator, ctx.target, ctx.game));
      record.actionType = 'passive';
      record.msg = this.customSuccessMessage.bind(this);
      return true;
    }

    return false;
  }

  customSuccessMessage(args: SuccessArgs) {
    return `${bold(args.initiator.nick)} пробил защиту ${bold(args.target.nick)} умением ${italic(this.displayName)}`;
  }

  customMessage(args: SuccessArgs) {
    return `${bold(args.initiator.nick)} использовал ${italic(this.displayName)}`;
  }
}

export const vitalStrike = new VitalStrike();
