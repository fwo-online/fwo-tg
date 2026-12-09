import type { BranchKey } from '@fwo/shared';
import type { ActionKey } from '@/arena/ActionService';
import { BaseAction, type BaseActionContext } from '@/arena/Constuructors/BaseAction';
import type { ProfsLvl } from '@/data/profs';
import MiscService from '../MiscService';
import type { Player } from '../PlayersService';
import type { ActionType } from './types';

export interface PassiveSkillAttributes {
  name: ActionKey;
  chance: number[];
  effect: number[];
  bonusCost: number[];
  displayName: string;
  description: string;
  profList?: ProfsLvl;
  branch?: BranchKey;
  branches?: BranchKey[];
  weaponTypes?: string[];
  actionTypes?: ActionType[];
  skipChance?: boolean;
}

/**
 * Для пассивных навыков run вызывается один раз при инициализации игрока.
 * В run должно происходить накладывание эффектов или изменение базовых статов игрока
 */
export abstract class PassiveSkillConstructor extends BaseAction {
  name: ActionKey;
  displayName: string;
  description: string;
  chance: number[];
  effect: number[];
  bonusCost: number[];
  profList?: ProfsLvl;
  branch?: BranchKey;
  branches: BranchKey[] = [];
  actionType: ActionType = 'passive';
  weaponTypes?: string[];
  actionTypes?: ActionType[];
  skipChance: boolean;

  constructor(attributes: PassiveSkillAttributes) {
    super();

    this.name = attributes.name;
    this.chance = attributes.chance;
    this.effect = attributes.effect;
    this.bonusCost = attributes.bonusCost;
    this.displayName = attributes.displayName;
    this.description = attributes.description;
    this.profList = attributes.profList;
    this.branches = attributes.branches ?? (attributes.branch ? [attributes.branch] : []);
    this.branch = attributes.branch ?? this.branches[0];
    this.skipChance = attributes.skipChance ?? false;
    if (attributes.weaponTypes) {
      this.weaponTypes = attributes.weaponTypes;
    }
    if (attributes.actionTypes) {
      this.actionTypes = attributes.actionTypes;
    }
  }

  override cast(initiator: Player) {
    // @ts-expect-error
    const context = this.createContext(initiator);
    this.run(context);
    return context;
  }

  isActive(initiator: Player) {
    return Boolean(initiator.getPassiveSkillLevel(this.name));
  }

  checkChance(ctx: BaseActionContext) {
    return MiscService.rndm('1d100') <= this.getChance(ctx);
  }

  getChance({ initiator }: BaseActionContext) {
    const initiatorSkillLvl = initiator.getPassiveSkillLevel(this.name);
    return this.chance[initiatorSkillLvl - 1];
  }

  getEffect({ initiator }: BaseActionContext) {
    const initiatorSkillLvl = initiator.getPassiveSkillLevel(this.name);
    return this.effect[initiatorSkillLvl - 1];
  }

  checkWeapon(initiator: Player): boolean {
    if (!this.weaponTypes?.length) {
      return true;
    }
    return initiator.weapon.isOfType(this.weaponTypes);
  }

  checkAction(action?: BaseAction): boolean {
    if (!action || !this.actionTypes?.length) {
      return true;
    }
    return this.actionTypes.includes(action.actionType);
  }

  /**
   * @description применяет контекст, проверяет actionType, weaponType, активно ли умение и шанс
   */
  canTrigger(ctx: BaseActionContext): boolean {
    if (!this.checkAction(ctx.action)) {
      return false;
    }

    const { initiator, target, game } = ctx;
    const context = this.createContext(initiator, target, game, { proc: ctx.proc });

    if (!this.checkWeapon(initiator)) {
      return false;
    }

    if (!this.isActive(initiator)) {
      return false;
    }

    return this.checkChance(context);
  }
}
