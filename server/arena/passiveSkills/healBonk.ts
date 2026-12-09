import type { BaseActionContext } from '@/arena/Constuructors/BaseAction';
import { PassiveSkillConstructor } from '@/arena/Constuructors/PassiveSkillConstructor';
import type { SuccessArgs } from '@/arena/Constuructors/types';
import { effectService } from '@/arena/EffectService';
import { bold, brackets, italic } from '@/utils/formatString';

class HealBonk extends PassiveSkillConstructor {
  constructor() {
    super({
      name: 'healBonk',
      displayName: '🔔 Целебный боньк',
      description:
        'Атака издаёт целебный "боньк". Звукотерапия лечит случайного союзника. Не спрашивайте, это магия',
      chance: [50, 75, 100],
      effect: [0.5, 1, 2],
      bonusCost: [],
      weaponTypes: ['heal'],
      actionTypes: ['phys'],
    });
  }

  run(ctx: BaseActionContext) {
    const { initiator } = ctx;

    initiator.affects.addPassive({
      action: healBonk.name,
      initiator,
      value: 0,
      onDamageDealt(ctx) {
        healBonk.onDamageDealt(ctx);
      },
    });
  }

  onDamageDealt(ctx: BaseActionContext) {
    if (!this.canTrigger(ctx)) {
      return;
    }

    const { initiator, game } = ctx;

    const allies = game.players.getAliveAllies(initiator);
    allies.push(initiator);

    const randomAlly = game.players.getRandom(allies);
    const context = this.createContext(initiator, randomAlly, game);
    context.status.effect = ctx.status.effect * this.getEffect(context);

    effectService.heal(context);

    ctx.addAffect(this, context);
  }

  customMessage(args: SuccessArgs) {
    return `${italic(args.action)} ${bold(args.initiator.nick)} бонькнул ${
      // biome-ignore lint/style/noNonNullAssertion: caught
      bold(args.initiator.weapon.item!.info!.case!)
    } ${brackets(`${args.target.nick}: 💖${args.effect}/${args.hp}`)}`;
  }
}

export const healBonk = new HealBonk();
