import type { BaseActionContext } from '@/arena/Constuructors/BaseAction';
import { PassiveSkillConstructor } from '@/arena/Constuructors/PassiveSkillConstructor';
import type { SuccessArgs } from '@/arena/Constuructors/types';
import { floatNumber } from '@/utils/floatNumber';
import { bold, brackets, italic } from '@/utils/formatString';

const weaponTypes = ['range'];
const MAX_STACKS = 3;
const BONUS_PER_STACK = 0.05; // +5% урона за стак

/**
 * 🏹 Кураж
 * Успешные попадания из оружия дальнего боя накапливают боевой кураж:
 * восстанавливают энергию и увеличивают урон последующих атак (до 3 стаков)
 */
class Momentum extends PassiveSkillConstructor {
  weaponTypes = weaponTypes;

  constructor() {
    super({
      name: 'momentum',
      displayName: '🏹 Кураж',
      description:
        'Каждое попадание из оружия дальнего боя накапливает кураж: восстанавливает энергию и увеличивает урон атак',
      chance: [100, 100, 100],
      effect: [2, 3, 5],
      profList: { l: 1 },
      bonusCost: [10, 20, 30],
      branches: ['barrage'],
      actionTypes: ['phys'],
    });
  }

  run(ctx: BaseActionContext) {
    const { initiator } = ctx;

    initiator.affects.addPassive({
      action: this.name,
      initiator,
      value: 0,
      onBeforeDamageDeal(ctx) {
        momentum.onBeforeDamageDeal(ctx);
      },
      onDamageDealt(ctx) {
        momentum.onDamageDealt(ctx);
      },
    });
  }

  onBeforeDamageDeal(ctx: BaseActionContext) {
    if (!this.canTrigger(ctx) || !ctx.action.effectType) {
      return;
    }

    const stackAffect = ctx.initiator.affects
      .getEffectsByAction(this.name)
      .find(({ type }) => type === 'effect');

    const stacks = stackAffect?.value ?? 0;
    if (stacks <= 0) {
      return;
    }

    ctx.status.effect = 1 + stacks * BONUS_PER_STACK;

    ctx.status.mulEffectPart(ctx.action.effectType, ctx.status.effect);
  }

  onDamageDealt(ctx: BaseActionContext) {
    if (!this.canTrigger(ctx) || !ctx.action.effectType) {
      return;
    }

    const { initiator } = ctx;
    const context = ctx.clone();
    const effect = floatNumber(this.getEffect(context) * context.proc);

    context.status.effect = effect;

    // Восстанавливаем энергию
    initiator.stats.up('en', effect);

    // Добавляем / обновляем стак куража
    const currentStack = initiator.affects
      .getEffectsByAction(this.name)
      .find((a) => a.type === 'effect');
    if (currentStack) {
      currentStack.value = Math.min((currentStack.value ?? 0) + 1, MAX_STACKS);
    } else {
      initiator.affects.addEffect({
        action: this.name,
        initiator,
        value: 1,
      });
    }

    ctx.addAffect(this, context);
  }

  customMessage(args: SuccessArgs) {
    return `${italic(this.displayName)}: ${bold(args.initiator.nick)} поймал кураж ${brackets(`⚡+${args.effect} энергии`)}`;
  }
}

export const momentum = new Momentum();
export default momentum;
