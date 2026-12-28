import { escapeRegExp } from 'es-toolkit';
import type { UpdateQuery } from 'mongoose';
import ValidationError from '@/arena/errors/ValidationError';
import type { Char } from '@/models/character';
import type { Clan } from '@/models/clan';
import { ClanModel } from '@/models/clan';

export async function getClans(): Promise<Clan[]> {
  const clans = await ClanModel.find()
    .populate<{ players: Char[] }>('players')
    .populate<{ requests: Char[] }>('requests')
    .populate<{ owner: Char }>('owner');

  return clans.map((clan) => clan.toObject());
}

export async function updateClan(id: string, query: UpdateQuery<Clan>): Promise<Clan> {
  const clan = await ClanModel.findByIdAndUpdate(id, query, { returnDocument: 'after' })
    .orFail(new Error('Клан не найден'))
    .populate<{ players: Char[] }>('players')
    .populate<{ requests: Char[] }>('requests')
    .populate<{ owner: Char }>('owner');

  return clan.toObject();
}

export async function getClanByPlayerRequest(id: string): Promise<Clan | undefined> {
  const clan = await ClanModel.findOne({ requests: id });
  return clan?.toObject();
}

export async function getClanById(id: string): Promise<Clan> {
  const clan = await ClanModel.findById(id)
    .orFail(new ValidationError('Клан не найден'))
    .populate<{ players: Char[] }>('players')
    .populate<{ requests: Char[] }>('requests')
    .populate<{ owner: Char }>('owner');

  return clan.toObject();
}

export async function deleteClan(_id: string, owner: string): Promise<void> {
  await ClanModel.deleteOne({ _id, owner }).orFail(new Error('Клан не найден'));
}

export async function createClan(owner: string, name: string): Promise<Clan> {
  const exists = await ClanModel.exists({
    name: { $regex: `^${escapeRegExp(name)}$`, $options: 'i' },
  });
  if (exists) {
    throw new ValidationError('Кто-то придумал это до тебя!');
  }

  try {
    const createdClan = await ClanModel.create({
      owner,
      name,
      players: [owner],
    });

    return getClanById(createdClan._id.toString());
  } catch (e) {
    if (typeof e === 'object' && e !== null && 'code' in e && e.code === 11000) {
      const keyPattern =
        'keyPattern' in e && typeof e.keyPattern === 'object' && e.keyPattern !== null
          ? (e.keyPattern as Record<string, unknown>)
          : undefined;
      if (keyPattern?.owner) {
        throw new ValidationError('Вы уже владеете кланом');
      }
      throw new ValidationError('Кто-то придумал это до тебя!');
    }
    throw e;
  }
}
