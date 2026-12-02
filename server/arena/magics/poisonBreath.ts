import { EffectType, OrderType } from '@fwo/shared';
import type { BaseActionContext } from '@/arena/Constuructors/BaseActionContext';
import { effectService } from '@/arena/EffectService';
import { DmgMagic } from '../Constuructors/DmgMagicConstructor';

/**
 * Ядовитое дыхание
 * Основное описание магии общее требовани есть в конструкторе
 */
class PoisonBreath extends DmgMagic {
  constructor() {
    super({
      name: 'poisonBreath',
      displayName: 'Ядовитое дыхание',
      desc: 'Повреждает цель ядовитым дыханием, нанося урон.',
      cost: 6,
      baseExp: 12,
      costType: 'mp',
      lvl: 1,
      orderType: OrderType.Enemy,
      aoeType: 'target',
      magType: 'bad',
      chance: [92, 94, 95],
      effect: ['1d3+1', '1d3+2', '1d3+3'],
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

export default new PoisonBreath();
