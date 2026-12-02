import { EffectType, OrderType } from '@fwo/shared';
import type { BaseActionContext } from '@/arena/Constuructors/BaseActionContext';
import { effectService } from '@/arena/EffectService';
import { DmgMagic } from '../Constuructors/DmgMagicConstructor';

/**
 * Кислотный плевок
 * Основное описание магии общее требовани есть в конструкторе
 */
class AcidSpittle extends DmgMagic {
  constructor() {
    super({
      name: 'acidSpittle',
      displayName: 'Кислотный плевок',
      desc: 'Кислотный плевок',
      cost: 10,
      baseExp: 12,
      costType: 'mp',
      lvl: 3,
      orderType: OrderType.Enemy,
      aoeType: 'target',
      magType: 'bad',
      chance: [92, 94, 95],
      effect: ['1d3+3', '1d3+4', '1d3+5'],
      dmgType: EffectType.Acid,
      profList: ['m'],
      branches: ['darkness'],
    });
  }

  /**
   * Основная функция запуска магии
   */
  run(ctx: BaseActionContext): void {
    ctx.status.effect = this.effectVal(ctx);
    effectService.damage(ctx);
  }
}

export default new AcidSpittle();
