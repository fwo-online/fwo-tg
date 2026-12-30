import { EffectType, OrderType } from '@fwo/shared';
import type { BaseActionContext } from '@/arena/Constuructors/BaseActionContext';
import { effectService } from '@/arena/EffectService';
import { bold, italic } from '../../utils/formatString';
import { DmgMagic } from '../Constuructors/DmgMagicConstructor';
import type { SuccessArgs } from '../Constuructors/types';

/**
 * Магическая искра
 * Стартовое базовое заклинание мага вне веток специализации
 */
class MagicSpark extends DmgMagic {
  private case = 'Магическую искру';

  constructor() {
    super({
      name: 'magicSpark',
      displayName: 'Магическая искра',
      desc: 'Выпускает базовый сгусток магии, наносящий небольшой урон цели.',
      cost: 2,
      baseExp: 6,
      costType: 'mp',
      lvl: 1,
      orderType: OrderType.Enemy,
      aoeType: 'target',
      magType: 'bad',
      chance: [90, 92, 94],
      effect: ['1d2', '1d3', '1d4'],
      dmgType: EffectType.Clear,
      profList: ['m'],
      branches: [],
    });
  }

  /**
   * Основная функция запуска магии
   */
  run(ctx: BaseActionContext): void {
    ctx.status.effect = this.effectVal(ctx);
    effectService.damage(ctx);
  }

  customMessage(args: SuccessArgs): string {
    const { initiator, target } = args;
    return `${bold(initiator.nick)} выпускает ${italic(this.case)} в ${bold(target.nick)}`;
  }
}

export default new MagicSpark();
