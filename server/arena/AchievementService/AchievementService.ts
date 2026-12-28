import type { AchievementPublic, AchievementReward } from '@fwo/shared';
import type { QueryFilter, UpdateQuery } from 'mongoose';
import type { CharacterService } from '@/arena/CharacterService';
import ValidationError from '@/arena/errors/ValidationError';
import type { Char } from '@/models/character';
import { withCharacterLock } from '@/utils/keyedLock';
import { ACHIEVEMENT_DEFINITIONS } from './AchievementDefinitions';

export class AchievementService {
  /**
   * Получить список всех достижений с актуальным прогрессом из статистики персонажа
   */
  static getAchievements(character: CharacterService): AchievementPublic[] {
    const claimed = new Set(character.charObj.claimedAchievements || []);
    const stats = character.charObj.statistics || ({} as any);

    return ACHIEVEMENT_DEFINITIONS.map((def) => {
      const current = def.stat === 'lvl' ? character.lvl : (stats[def.stat] ?? 0);
      const completed = current >= def.goal;

      return {
        ...def,
        maxProgress: def.goal,
        progress: Math.min(current, def.goal),
        completed,
        claimed: claimed.has(def.id),
      };
    });
  }

  /**
   * Забрать награду за выполненное достижение
   */
  static async claim(
    character: CharacterService,
    achievementId: string,
  ): Promise<AchievementReward> {
    return withCharacterLock(character.id, async () => {
      const def = ACHIEVEMENT_DEFINITIONS.find((d) => d.id === achievementId);
      if (!def) {
        throw new ValidationError('Достижение не найдено');
      }

      const stats = character.charObj.statistics || ({} as any);
      const current = def.stat === 'lvl' ? character.lvl : (stats[def.stat] ?? 0);

      if (current < def.goal) {
        throw new ValidationError('Достижение еще не выполнено');
      }

      if (character.charObj.claimedAchievements?.includes(achievementId)) {
        throw new ValidationError('Награда уже получена');
      }

      const delta = character.resources.getRewardDelta({
        exp: def.reward.exp,
        gold: def.reward.gold,
        components: def.reward.components,
      });

      const inc: Record<string, number> = {};
      if (delta.gold) {
        inc.gold = delta.gold;
      }
      if (delta.exp) {
        inc.exp = delta.exp;
      }
      if (delta.bonus) {
        inc.bonus = delta.bonus;
      }
      if (delta.free) {
        inc.free = delta.free;
      }
      for (const [key, value] of Object.entries(delta.components ?? {})) {
        if (value) {
          inc[`components.${key}`] = value;
        }
      }

      const update: Record<string, unknown> = {
        $addToSet: {
          claimedAchievements: achievementId,
          ...(def.reward.titleReward ? { unlockedTitles: def.reward.titleReward } : {}),
        },
        ...(Object.keys(inc).length ? { $inc: inc } : {}),
      };

      const updated = await character.persistUpdate(update as UpdateQuery<Char>, {
        filter: { claimedAchievements: { $ne: achievementId } } as QueryFilter<Char>,
      });
      if (!updated) {
        throw new ValidationError('Награда уже получена');
      }

      return def.reward;
    });
  }

  /**
   * Установить активный титул персонажа
   */
  static async setActiveTitle(character: CharacterService, title: string | null): Promise<void> {
    if (title === null || title === '') {
      await character.persistUpdate({ $unset: { activeTitle: '' } });
      character.charObj.activeTitle = undefined;
      return;
    }

    const unlocked = character.charObj.unlockedTitles ?? [];
    if (!unlocked.includes(title)) {
      throw new ValidationError('Титул не разблокирован');
    }

    await character.persistUpdate({ $set: { activeTitle: title } });
  }
}
