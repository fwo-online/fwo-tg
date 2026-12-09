import { OrderType } from '@fwo/shared';
import type { BaseActionContext } from '@/arena/Constuructors/BaseActionContext';
import { bold } from '../../utils/formatString';
import { CommonMagic } from '../Constuructors/CommonMagicConstructor';
import type { SuccessArgs } from '../Constuructors/types';

/**
 * Магический доспех
 * Основное описание магии общее требовани есть в конструкторе
 */
class MagicArmor extends CommonMagic {
  constructor() {
    super({
      name: 'magicArmor',
      displayName: 'Магический доспех',
      desc: 'Создает магический доспех на маге',
      cost: 3,
      baseExp: 6,
      costType: 'mp',
      lvl: 1,
      orderType: OrderType.All,
      aoeType: 'target',
      magType: 'good',
      chance: [100, 100, 100],
      effect: ['1d2+3', '1d2+4', '1d2+5'],
      profList: ['m'],
      branches: ['arcana'],
    });
  }

  run(ctx: BaseActionContext) {
    const { target } = ctx;
    target.stats.up('phys.defence', this.effectVal(ctx));
  }

  // eslint-disable-next-line class-methods-use-this
  customMessage(args: SuccessArgs) {
    const { initiator, target, effect } = args;
    const effectStr = effect?.toString() || '';
    return `${bold(initiator.nick)} поднимает защиту ${bold(target.nick)} на ${bold(effectStr)}pt`;
  }
}

export default new MagicArmor();
