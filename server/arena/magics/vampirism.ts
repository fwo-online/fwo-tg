import { EffectType, OrderType } from '@fwo/shared';
import type { BaseActionContext } from '@/arena/Constuructors/BaseActionContext';
import type { SuccessArgs } from '@/arena/Constuructors/types';
import { effectService } from '@/arena/EffectService';
import { floatNumber } from '@/utils/floatNumber';
import { bold, italic } from '@/utils/formatString';
import { DmgMagic } from '../Constuructors/DmgMagicConstructor';

/**
 * Вампиризм
 * Основное описание магии общее требовани есть в конструкторе
 */
class Vampirism extends DmgMagic {
  constructor() {
    super({
      name: 'vampirism',
      displayName: 'Вампиризм',
      desc: 'Возвращает часть нанесеного урона в качесте жизней',
      cost: 12,
      baseExp: 10,
      costType: 'mp',
      lvl: 3,
      orderType: OrderType.Enemy,
      aoeType: 'target',
      magType: 'bad',
      chance: [92, 94, 95],
      effect: ['1d2+1', '1d2+2', '1d2+3'],
      dmgType: EffectType.Clear,
      profList: ['m'],
      branches: ['darkness', 'arcana'],
    });
  }

  /**
   * Основная функция запуска магии
   */
  run(ctx: BaseActionContext): void {
    ctx.status.effect = this.effectVal(ctx);
    effectService.lifesteal(ctx);
  }

  customMessage({ initiator, target, effect, hp }: SuccessArgs): string {
    const heal = floatNumber(Math.max(0, effect - Math.abs(Math.min(0, hp))));
    return `${bold(initiator.nick)} сотворил ${italic(this.displayName)} на ${bold(target.nick)} нанеся ${bold(effect.toString())} и восстановив себе ${bold(heal.toString())} здоровья`;
  }
}

export default new Vampirism();
