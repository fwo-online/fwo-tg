import { type Contract, ContractType, type GameResult, QuestType } from '@fwo/shared';
import { isNotNil } from 'es-toolkit';
import type { ClientSession, UpdateQuery } from 'mongoose';
import { claimContractReward } from '@/api/character';
import type { CharacterService } from '@/arena/CharacterService/CharacterService';
import { ContractService } from '@/arena/ContractService/ContractService';
import ValidationError from '@/arena/errors/ValidationError';
import type { Char } from '@/models/character';
import type { Item } from '@/models/item';
import { withCharacterLock } from '@/utils/keyedLock';

export class CharacterQuests {
  constructor(private character: CharacterService) {}

  get contracts() {
    return this.character.charObj.contracts;
  }

  setContracts(contracts: Contract[], contractsGeneratedAt: Date) {
    this.character.charObj.contracts = contracts;
    this.character.charObj.contractsGeneratedAt = contractsGeneratedAt;
  }

  async updateQuestProgress(result: GameResult) {
    // --- Существующие item-квесты ---
    await this.updateItemsQuestProgress(result);
    // --- Ежедневные контракты ---
    await this.updateContractProgress(result);
  }

  private async updateItemsQuestProgress(result: GameResult) {
    const itemsToUpdate = Array.from(this.character.inventory.equipment.values())
      .map((item) => this.character.inventory.getItem(item._id.toString()))
      .filter(isNotNil);
    const updatedItems = itemsToUpdate
      .map((item) => this.updateItemQuestProgressForItem(item, result))
      .filter(isNotNil);

    await this.character.inventory.updateItems(updatedItems);
  }

  private updateItemQuestProgressForItem(
    item: Item,
    { damage = 0, heal = 0, kills = 0 }: GameResult,
  ) {
    const quest = item.passive?.quest;
    if (!item.passive || !quest) {
      return;
    }

    if (quest.progress >= quest.goal || item.passive.unlocked) {
      return;
    }

    switch (quest.type) {
      case QuestType.Kills:
        quest.progress += kills;
        break;
      case QuestType.Damage:
        quest.progress += damage;
        break;
      case QuestType.Heal:
        quest.progress += heal;
        break;
    }

    quest.progress = Math.min(quest.progress, quest.goal);

    if (quest.progress >= quest.goal) {
      item.passive.unlocked = true;
    }

    item.passive.quest = quest;

    return item;
  }

  private async updateContractProgress(result: GameResult) {
    await withCharacterLock(this.character.id, async () => {
      if (!this.contracts?.length) {
        return;
      }

      const { damage = 0, kills = 0, heal = 0, abilitiesUsed = 0 } = result;
      const fields: Record<string, number> = {};

      this.contracts.forEach((contract, idx) => {
        if (contract.claimed) {
          return;
        }

        let delta = 0;
        switch (contract.type) {
          case ContractType.Damage:
            delta = damage;
            break;
          case ContractType.Kills:
            delta = kills;
            break;
          case ContractType.Heal:
            delta = heal;
            break;
          case ContractType.UseAbility:
            delta = abilitiesUsed;
            break;
        }

        const newProgress = Math.min(contract.progress + delta, contract.goal);
        if (newProgress !== contract.progress) {
          fields[`contracts.${idx}.progress`] = newProgress;
        }
      });

      if (Object.keys(fields).length) {
        await this.character.persistUpdate({ $set: fields } as UpdateQuery<Char>);
      }
    });
  }

  /**
   * Собирает `$set`-поля прогресса лесных контрактов без записи в БД.
   * `level` позволяет учесть опыт, начисленный в том же атомарном апдейте.
   */
  buildForestContractProgressUpdate(
    resolvedCount: number,
    level = this.character.lvl,
  ): Record<string, number> | undefined {
    if (!resolvedCount || !this.contracts?.length) {
      return;
    }

    const forestPhase = ContractService.getForestPhase(level);
    const fields: Record<string, number> = {};

    this.contracts.forEach((contract, idx) => {
      if (contract.claimed) {
        return;
      }
      if (contract.type !== ContractType.ForestLocations) return;

      const contractPhase = ContractService.getForestPhase(level);
      if (contractPhase !== forestPhase) return;

      const newProgress = Math.min(contract.progress + resolvedCount, contract.goal);
      if (newProgress !== contract.progress) {
        fields[`contracts.${idx}.progress`] = newProgress;
      }
    });

    if (!Object.keys(fields).length) {
      return;
    }

    return fields;
  }

  /** Обновить прогресс лесных контрактов (вызывается при окончании леса) */
  async updateForestContractProgress(resolvedCount: number, session?: ClientSession) {
    if (!resolvedCount) {
      return;
    }

    await withCharacterLock(this.character.id, async () => {
      const fields = this.buildForestContractProgressUpdate(resolvedCount);

      if (fields) {
        await this.character.persistUpdate({ $set: fields } as UpdateQuery<Char>, { session });
      }
    });
  }

  async claimContract(idx: number) {
    await withCharacterLock(this.character.id, async () => {
      const contract = this.contracts?.[idx];

      if (!contract) {
        throw new ValidationError('Контракт не найден');
      }
      if (contract.claimed) {
        throw new ValidationError('Награда уже получена');
      }
      if (contract.progress < contract.goal) {
        throw new ValidationError('Контракт не выполнен');
      }

      // Условный атомарный апдейт помечает контракт полученным и начисляет награду
      // в одном запросе: защищает от повторной выдачи даже при параллельных
      // запросах на разных инстансах процесса и не оставляет частичных изменений.
      const delta = this.character.resources.getRewardDelta({
        gold: contract.gold,
        exp: contract.exp,
        components: contract.components,
      });
      const updated = await claimContractReward(this.character.id, idx, contract.goal, delta);
      if (!updated) {
        throw new ValidationError('Контракт не может быть получен');
      }

      // Награда уже записана в БД — синхронизируем кэш один раз, без persistUpdate,
      // чтобы ретрай или ошибка сохранения не начислили награду повторно.
      contract.claimed = true;
      this.character.resources.applyRewardToCache({
        gold: contract.gold,
        exp: contract.exp,
        components: contract.components,
      });
    });
  }
}
