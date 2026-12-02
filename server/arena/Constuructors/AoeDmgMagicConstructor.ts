import type { BaseActionContext } from '@/arena/Constuructors/BaseActionContext';
import { DmgMagic } from './DmgMagicConstructor';
import type { ActionType } from './types';

export abstract class AoeDmgMagic extends DmgMagic {
  actionType: ActionType = 'aoe-dmg-magic';

  calculateExp(ctx: BaseActionContext): void {
    super.calculateExp(ctx);
    this.calculateAoeExp(ctx);
  }

  calculateAoeExp(ctx: BaseActionContext) {
    ctx.status.expArr.forEach((item) => {
      item.exp = this.getEffectExp(ctx, item.val ?? 0);
    });
  }
}
