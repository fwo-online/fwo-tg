import type { BaseActionContext } from '@/arena/Constuructors/BaseActionContext';
import { effectService } from '@/arena/EffectService';
import { CommonMagic } from '../Constuructors/CommonMagicConstructor';
import type { ActionType } from '../Constuructors/types';

export class HealMagic extends CommonMagic {
  actionType: ActionType = 'heal-magic';

  run(ctx: BaseActionContext): void {
    ctx.status.effect = this.effectVal(ctx);
    effectService.heal(ctx);
  }

  calculateExp(ctx: BaseActionContext): void {
    ctx.status.exp = Math.round(ctx.status.effect * 10 * ctx.initiator.proc);
  }
}
