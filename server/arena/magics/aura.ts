import type { BaseActionContext } from '@/arena/Constuructors/BaseActionContext';
import { CommonMagic } from '@/arena/Constuructors/CommonMagicConstructor';
import { LongMagic } from '../Constuructors/LongMagicConstructor';

/**
 * Малая аура
 * Основное описание магии общее требовани есть в конструкторе
 */
export abstract class Aura extends CommonMagic {
  abstract effectInstanse: AuraEffect;

  run(ctx: BaseActionContext): void {
    const { initiator, target } = ctx;
    target.affects.addLongEffect({
      action: this.name,
      initiator,
      duration: initiator.stats.val('spellLength'),
      proc: ctx.proc,
      onCast: (game, affect) => {
        this.effectInstanse.cast(initiator, target, game, {
          proc: affect.proc,
          duration: affect.type === 'long-effect' ? affect.duration : undefined,
        });
      },
    });
  }
}

export class AuraEffect extends LongMagic {
  run(ctx: BaseActionContext): void {
    const { target } = ctx;
    target.stats.up('phys.defence', this.effectVal(ctx));
  }
}
