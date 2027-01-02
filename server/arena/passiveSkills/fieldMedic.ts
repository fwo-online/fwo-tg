import type { BaseActionContext } from '@/arena/Constuructors/BaseAction';
import {
  type PassiveSkillAttributes,
  PassiveSkillConstructor,
} from '@/arena/Constuructors/PassiveSkillConstructor';
import type { BreaksMessage, SuccessArgs } from '@/arena/Constuructors/types';
import { bold, italic } from '@/utils/formatString';

/**
 * 🏃 Полевой медик
 * Опыт выживания в суровых условиях: с шансом 30–60% усиливает «Лечение руками» на 30–60%
 * и с тем же шансом предотвращает его прерывание физическими атаками противников
 */
const params: PassiveSkillAttributes = {
  name: 'fieldMedic',
  displayName: '🏃 Полевой медик',
  description:
    'С шансом 30–60% усиливает «Лечение руками» на 30–60% и защищает его от прерывания атаками врагов',
  chance: [30, 45, 60],
  effect: [30, 45, 60],
  profList: { l: 1 },
  bonusCost: [10, 20, 30],
  branches: ['scout'],
  actionTypes: ['heal'],
};

class FieldMedic extends PassiveSkillConstructor {
  run(ctx: BaseActionContext) {
    const { initiator } = ctx;

    initiator.affects.addPassive({
      action: this.name,
      initiator,
      value: 0,
      onBeforeHealDeal(ctx) {
        fieldMedicBuff.onBeforeHealDeal(ctx);
      },
      onCastFail(ctx, reason) {
        return fieldMedic.onCastFail(ctx, reason);
      },
    });
  }

  onCastFail(ctx: BaseActionContext, _reason: SuccessArgs | SuccessArgs[] | BreaksMessage) {
    if (this.canTrigger(ctx)) {
      return ctx.addAffect(this, ctx.clone());
    }
  }

  customMessage(args: SuccessArgs) {
    return `${italic(this.displayName)}: ${bold(args.initiator.nick)} завершил исцеление вопреки атакам врага`;
  }
}

class FieldMedicBuff extends PassiveSkillConstructor {
  run(): void {
    //
  }

  onBeforeHealDeal(ctx: BaseActionContext) {
    if (this.canTrigger(ctx)) {
      const context = ctx.clone();
      ctx.status.effect *= 1 + this.getEffect(context) / 100;
      ctx.addAffect(this, ctx);
    }
  }

  customMessage(args: SuccessArgs) {
    const initiatorSkillLvl = args.initiator.getPassiveSkillLevel(this.name);
    const effect = this.effect[initiatorSkillLvl - 1];
    return `${italic(this.displayName)}: ${bold(args.initiator.nick)} 💖+${effect}%`;
  }
}

export const fieldMedic = new FieldMedic(params);
export const fieldMedicBuff = new FieldMedicBuff(params);
export default fieldMedic;
