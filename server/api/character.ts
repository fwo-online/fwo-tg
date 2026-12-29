import type { ItemWear } from '@fwo/shared';
import type { ClientSession, QueryFilter, UpdateQuery } from 'mongoose';
import { Types } from 'mongoose';
import type { Char } from '@/models/character';
import { CharModel } from '@/models/character';
import type { Clan } from '@/models/clan';
import type { Item } from '@/models/item';

export async function findCharacter(query: QueryFilter<Char>) {
  const character = await CharModel.findOne({ ...query, deleted: false })
    .orFail(new Error('Персонаж не найден'))
    .populate<{ items: Item[] }>('items')
    .populate<{ equipment: Map<ItemWear, Item> }>('equipment')
    .populate<{ clan: Clan }>('clan');

  const char = character.toObject({ minimize: false });

  return char;
}

export async function findCharacters(query: QueryFilter<Char>) {
  const characters = await CharModel.find({ ...query, deleted: false })
    .populate<{ items: Item[] }>('items')
    .populate<{ equipment: Map<ItemWear, Item> }>('equipment')
    .populate<{ clan: Clan }>('clan');

  return characters.map((c) => c.toObject({ minimize: false }));
}

export async function hasCharacter(query: QueryFilter<Char>) {
  const character = await CharModel.exists({ ...query, deleted: false, active: true });

  return !!character;
}

export async function removeCharacter(_id?: string) {
  const character = await CharModel.findOneAndUpdate(
    { _id, deleted: false },
    { deleted: true },
  ).orFail(new Error('Персонаж не найден'));

  return character.deleted;
}

export async function createCharacter(
  charObj: Pick<Char, 'nickname' | 'prof' | 'sex' | 'owner' | 'harks' | 'magics'>,
) {
  return CharModel.create(charObj);
}

/**
 * Атомарно помечает контракт как полученный и начисляет награду, только если он
 * ещё не получен и выполнен. Возвращает обновлённый документ или null, если
 * условие не выполнено.
 */
export async function claimContractReward(
  id: string,
  idx: number,
  goal: number,
  reward: {
    gold?: number;
    exp?: number;
    bonus?: number;
    free?: number;
    components?: Record<string, number>;
  },
) {
  const inc: Record<string, number> = {};

  if (reward.gold) inc.gold = reward.gold;
  if (reward.exp) inc.exp = reward.exp;
  if (reward.bonus) inc.bonus = reward.bonus;
  if (reward.free) inc.free = reward.free;

  for (const [component, value] of Object.entries(reward.components ?? {})) {
    if (value) {
      inc[`components.${component}`] = value;
    }
  }

  return CharModel.findOneAndUpdate(
    {
      _id: id,
      deleted: false,
      [`contracts.${idx}.claimed`]: false,
      [`contracts.${idx}.progress`]: { $gte: goal },
    },
    {
      $set: { [`contracts.${idx}.claimed`]: true },
      ...(Object.keys(inc).length > 0 ? { $inc: inc } : {}),
    },
    { returnDocument: 'after' },
  );
}

export async function updateCharacter(
  id: string,
  query: UpdateQuery<Char>,
  session?: ClientSession,
) {
  return CharModel.findByIdAndUpdate(id, query, { returnDocument: 'after', session }).orFail(
    new Error('Персонаж не найден'),
  );
}

export async function updateCharacterIf(
  id: string,
  filter: QueryFilter<Char>,
  query: UpdateQuery<Char>,
  session?: ClientSession,
) {
  return CharModel.findOneAndUpdate({ ...filter, _id: id, deleted: false }, query, {
    returnDocument: 'after',
    session,
  });
}

export async function deactivateOtherCharacters(owner: string, excludeId?: string) {
  return CharModel.updateMany(
    {
      owner,
      ...(excludeId ? { _id: { $ne: new Types.ObjectId(excludeId) } } : {}),
      deleted: false,
    },
    { $set: { active: false } },
  );
}

export async function activateCharacter(id: string) {
  return CharModel.findByIdAndUpdate(id, { $set: { active: true } }).orFail(
    new Error('Персонаж не найден'),
  );
}

export async function activateAnyCharacter(owner: string) {
  const character = await CharModel.findOne({ owner, deleted: false }).sort({
    active: -1,
    _id: 1,
  });
  if (!character) {
    return;
  }

  await deactivateOtherCharacters(owner, character._id.toString());
  await CharModel.updateOne({ _id: character._id }, { $set: { active: true } });
}

export async function getCharactersByPSR({ limit = 25, games = 25 } = {}) {
  return CharModel.find({
    deleted: false,
    'statistics.games': { $gte: games },
    psr: { $gte: 50 },
  })
    .populate<{ clan: Clan }>('clan')
    .sort({ psr: -1 })
    .limit(limit)
    .exec();
}
