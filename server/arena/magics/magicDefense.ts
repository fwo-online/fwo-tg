import { OrderType } from '@fwo/shared';
import type { BaseActionContext } from '@/arena/Constuructors/BaseActionContext';
import { bold } from '../../utils/formatString';
import { CommonMagic } from '../Constuructors/CommonMagicConstructor';
import type { SuccessArgs } from '../Constuructors/types';

/**
 * Магическая защита
 * Основное описание магии общее требовани есть в конструкторе
 */
class MagicDefense extends CommonMagic {
  constructor() {
    super({
      name: 'magicDefense',
      displayName: 'Магическая защита',
      desc: '',
      cost: 12,
      baseExp: 40,
      costType: 'mp',
      lvl: 2,
      orderType: OrderType.All,
      aoeType: 'target',
      magType: 'good',
      chance: [100, 100, 100],
      effect: ['1d4+4', '1d3+5', '1d2+6'],
      profList: ['p'],
      branches: ['protection'],
    });
  }

  run(ctx: BaseActionContext) {
    const { target } = ctx;
    target.stats.up('magic.defence', this.effectVal(ctx));
  }

  // eslint-disable-next-line class-methods-use-this
  customMessage(args: SuccessArgs) {
    const { initiator, target, effect } = args;
    const effectStr = effect?.toString() || '';
    return `${bold(initiator.nick)} увеличивает магическую защиту ${bold(target.nick)} на ${bold(effectStr)}pt`;
  }
}

export default new MagicDefense();
