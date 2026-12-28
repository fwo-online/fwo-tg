import type { Types } from 'mongoose';
import { CharModel } from '@/models/character';

export const id = '20261228_001_dedupe_active_characters';

/**
 * Перед созданием partial unique индекса `one_active_character_per_owner`
 * оставляет у каждого владельца ровно одного активного персонажа.
 * Предпочтение: больше опыта, затем более новый персонаж.
 */
export async function up(): Promise<void> {
  const duplicates = await CharModel.aggregate<{ _id: string; ids: Types.ObjectId[] }>([
    { $match: { deleted: false, active: true } },
    { $sort: { exp: -1, _id: -1 } },
    { $group: { _id: '$owner', ids: { $push: '$_id' }, count: { $sum: 1 } } },
    { $match: { count: { $gt: 1 } } },
  ]);

  for (const { ids } of duplicates) {
    const [, ...toDeactivate] = ids;
    if (toDeactivate.length > 0) {
      await CharModel.updateMany({ _id: { $in: toDeactivate } }, { $set: { active: false } });
    }
  }

  await CharModel.syncIndexes();
}
