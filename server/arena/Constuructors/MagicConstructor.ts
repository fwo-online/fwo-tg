import {
  type CharacterClass,
  type CostType,
  getLearnMagicCost,
  getRequiredMagicCharLvl,
  MAX_MAGIC_LVL,
  type MagicBranchId,
  type Magic as MagicSchema,
  type OrderType,
} from '@fwo/shared';
import type { ActionKey } from '@/arena/ActionService';
import { BaseAction, type BaseActionContext } from '@/arena/Constuructors/BaseAction';
import type { BaseActionContextOptions } from '@/arena/Constuructors/BaseActionContext';
import MiscService from '@/arena/MiscService';
import { floatNumber } from '../../utils/floatNumber';
import CastError from '../errors/CastError';
import type Game from '../GameService';
import type { Player } from '../PlayersService';
import type { ActionType, CustomMessage } from './types';

export interface MagicArgs {
  name: ActionKey;
  displayName: string;
  desc: string;
  cost: number;
  costType: 'mp' | 'en';
  lvl: number;
  orderType: OrderType;
  aoeType: 'target' | 'team' | 'targetAoe';
  baseExp: number;
  effect: string[];
  magType: 'bad' | 'good';
  chance: number[] | string[];
  profList: string[];
  branches?: MagicBranchId[];
  isCleansable?: boolean;
}

/**
 * Конструктор магии
 */
export interface Magic extends MagicArgs, CustomMessage {}

export abstract class Magic extends BaseAction {
  actionType: ActionType = 'magic';

  isLong = false;

  branches: MagicBranchId[] = [];

  isCleansable = true;

  /**
   * Создание магии
   * @param magObj Объект создаваемой магии
   */
  constructor(magObj: MagicArgs) {
    super();

    Object.assign(this, magObj);
    this.branches = magObj.branches ?? [];
    this.isCleansable = magObj.isCleansable ?? true;
  }

  // Дальше идут общие методы для всех магий
  /**
   * Общий метод каста магии
   * в нём выполняются общие функции для всех магий
   * @param initiator Объект кастера
   * @param target Объект цели
   * @param game Объект игры
   */
  cast(initiator: Player, target: Player, game: Game, options: BaseActionContextOptions) {
    const ctx = this.createContext(initiator, target, game, options);

    try {
      this.getCost(initiator);
      this.onBeforeRun(ctx);
      this.run(ctx); // вызов кастомного обработчика
      this.calculateExp(ctx);

      this.next(ctx);
    } catch (e) {
      if (ctx.isAffect) {
        throw e;
      }

      this.handleCastError(ctx, e);
    }

    return ctx;
  }

  override onBeforeRun(ctx: BaseActionContext): void {
    ctx.initiator.affects.withOnCastFail(() => this.checkChance(ctx), ctx);
    super.onBeforeRun(ctx);
  }

  /**
   * Функция списывающая с кастера требуемое
   * кол-во единиц за использование магии
   * Если кастеру хватило mp/en продолжаем,если нет, то возвращаем false
   * @param initiator Объект кастера
   */
  getCost(initiator: Player): void {
    if (this.isLong) {
      return;
    }

    const costValue = +initiator.stats.val(this.costType) - this.cost;
    if (costValue >= 0) {
      initiator.stats.set(this.costType, costValue);
    } else {
      throw new CastError('NO_MANA');
    }
  }

  /**
   * Функция расчитывает эксп за использование магии
   */
  calculateExp(ctx: BaseActionContext): void {
    ctx.status.exp = this.getEffectExp(ctx, ctx.status.effect || 0, this.baseExp);
  }

  getEffectExp(ctx: BaseActionContext, _effect: number, baseExp = 0) {
    return Math.round(baseExp * ctx.proc);
  }

  /**
   * Функция рассчитывает размер эффект от магии по стандартным дайсам
   * @return dice число эффекта
   */
  effectVal(ctx: BaseActionContext): number {
    const effect = this.getEffectVal(ctx);
    const modifiedEffect = this.modifyEffect(effect, ctx);
    ctx.status.effect = modifiedEffect;
    return modifiedEffect;
  }

  getEffectVal(ctx: BaseActionContext): number {
    const initiatorMagicLvl = ctx.initiator.getMagicLevel(this.name);
    return MiscService.dice(this.effect[initiatorMagicLvl - 1]) * ctx.proc;
  }

  modifyEffect(effect: number, { initiator }: BaseActionContext) {
    effect = this.applyCasterModifiers(effect, initiator);

    return floatNumber(effect);
  }

  applyCasterModifiers(effect: number, initiator: Player): number {
    return effect * (1 + 0.01 * initiator.stats.val('magic.attack'));
  }

  /**
   * Проверка прошла ли магия
   */
  checkChance(ctx: BaseActionContext): undefined {
    const chance = this.getChance(ctx);
    const failStreak = ctx.initiator.failStreak.get(this.name);
    const success = MiscService.pseudoRandomChance(chance, failStreak);

    console.debug(
      `${this.name} check chance:: ${chance}, streak: ${failStreak}, success: ${success}`,
    );
    if (!success) {
      ctx.initiator.failStreak.add(this.name);
      throw new CastError('CHANCE_FAIL');
    }

    ctx.initiator.failStreak.delete(this.name);
  }

  /**
   * Возвращает шанс прохождения магии
   * @return result шанс прохождения
   */
  getChance(ctx: BaseActionContext): number {
    const { initiator, target } = ctx;
    // FIXME временно fallback на 1 уровень для эффектов
    const initiatorMagicLvl = ctx.initiator.magics[this.name] ?? 1;
    const imc = initiator.modifiers.castChance; // мод шанс прохождения
    const castChance = initiator.getCastChance(this.name); // мод action'а
    const failChance = target.getFailChance(this.name);
    let chance = this.chance[initiatorMagicLvl - 1];
    if (typeof chance === 'string') {
      chance = MiscService.dice(chance);
    }
    let result = chance + imc;

    if (castChance) {
      // если модификатор шанса для этого скила есть,
      // то плюсуем его к шансу
      result += castChance;
    }

    if (failChance) {
      result -= failChance;
    }
    // тут нужно взять получившийся шанс и проверить ещё отношение mga цели
    // @todo magics cast chance
    if (this.magType === 'bad') {
      const attack = initiator.stats.val('magic.attack');
      const defence = target.stats.val('magic.defence');
      const ratio = attack / defence;

      result *= 1 - Math.exp(-1 * ratio);
    }
    console.debug(
      `${this.name} cast chance:: ${result * ctx.proc} (${result}), chance ${chance}, ratio (dmg): ${initiator.stats.val('magic.attack') / target.stats.val('magic.defence')} initiator:: ${initiator.nick}, target:: ${target.nick}, proc:: ${ctx.proc}`,
    );
    return result * ctx.proc;
  }

  toObject(): MagicSchema {
    const cost = getLearnMagicCost(this.lvl);
    const reqLvl = getRequiredMagicCharLvl(this.lvl);
    const classList: Partial<Record<CharacterClass, number>> = Object.fromEntries(
      this.profList.map((prof) => [prof as CharacterClass, reqLvl]),
    );

    return {
      name: this.name,
      displayName: this.displayName,
      description: this.desc,
      costType: this.costType as CostType,
      cost: this.cost,
      effect: this.effect,
      effectType: this.effectType,
      lvl: this.lvl,
      orderType: this.orderType,
      bonusCost: Array.from({ length: MAX_MAGIC_LVL }, () => cost),
      classList,
      branches: this.branches,
    };
  }
}
