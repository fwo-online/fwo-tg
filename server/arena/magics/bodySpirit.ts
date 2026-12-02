import { EffectType, OrderType } from '@fwo/shared';
import type { BaseActionContext } from '@/arena/Constuructors/BaseActionContext';
import { effectService } from '@/arena/EffectService';
import { DmgMagic } from '../Constuructors/DmgMagicConstructor';

const damageToManaMultiplier = 0.5;
const minimumTargetHeath = 0.5;

class Blessing extends DmgMagic {
  constructor() {
    super({
      name: 'bodySpirit',
      displayName: 'Дух тела',
      desc: 'Забирает жизнь цели, и превращает в ману кастующего',
      cost: 22,
      baseExp: 8,
      costType: 'mp',
      lvl: 4,
      orderType: OrderType.All,
      aoeType: 'target',
      magType: 'bad',
      dmgType: EffectType.Physical,
      chance: [92, 94, 95],
      effect: ['1d4', '1d5+2', '1d6+3'],
      profList: ['p'],
      branches: ['inquisition', 'holy'],
    });
  }

  run(ctx: BaseActionContext) {
    const { initiator, target } = ctx;

    const targetHp = target.stats.val('hp');
    const maxDamage = Math.max(targetHp - minimumTargetHeath, 0);

    ctx.status.effect = Math.min(this.effectVal(ctx), maxDamage);
    const value = effectService.damage(ctx);

    initiator.stats.up('mp', value * damageToManaMultiplier);
  }
}

export default new Blessing();
