import { OrderType } from '@fwo/shared';
import type { BaseActionContext } from '@/arena/Constuructors/BaseActionContext';
import { bold, italic } from '@/utils/formatString';
import { Skill } from '../Constuructors/SkillConstructor';
import type { SuccessArgs } from '../Constuructors/types';

/**
 * Берсерк
 */
class Berserk extends Skill {
  constructor() {
    super({
      name: 'berserk',
      displayName: '👹 Берсерк',
      desc: 'Повышает урон, но понижает магзащиту и атаку',
      cost: [8, 9, 10, 11, 12, 13],
      proc: 10,
      baseExp: 8,
      costType: 'en',
      orderType: OrderType.Self,
      aoeType: 'target',
      chance: [70, 75, 80, 85, 90, 95],
      effect: [1.1, 1.2, 1.3, 1.4, 1.5, 1.6],
      profList: { w: 4 },
      bonusCost: [10, 20, 30, 40, 60, 80],
      branch: 'berserker',
      branches: ['berserker'],
    });
  }

  run(ctx: BaseActionContext) {
    const { initiator } = ctx;
    const effect = this.getEffect(initiator) || 1;
    // изменяем
    initiator.stats.mul('hit.physical.max', effect);
    initiator.stats.mul('phys.attack', 1 / effect);
    initiator.stats.mul('magic.defence', 1 / effect);

    this.calculateExp(ctx);
  }

  customMessage(args: SuccessArgs) {
    return `${bold(args.initiator.nick)} использовал ${italic(this.displayName)}`;
  }
}

export default new Berserk();
