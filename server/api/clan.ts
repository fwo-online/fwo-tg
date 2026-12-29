import { escapeRegExp } from 'es-toolkit';
import type { ClientSession, UpdateQuery } from 'mongoose';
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

export async function getClanById(id: string, session?: ClientSession): Promise<Clan> {
  // ordered: true — populate в серии, иначе параллельные запросы внутри транзакции
  // приводят к ошибке драйвера MongoDB. См. документацию Mongoose по populate в транзакциях.
  const ordered = Boolean(session);
  const query = ClanModel.findById(id)
    .orFail(new ValidationError('Клан не найден'))
    .populate<{ players: Char[] }>({ path: 'players', ordered })
    .populate<{ requests: Char[] }>({ path: 'requests', ordered })
    .populate<{ owner: Char }>({ path: 'owner', ordered });

  if (session) {
    query.session(session);
  }

  const clan = await query;

  return clan.toObject();
}

export async function deleteClan(_id: string, owner: string): Promise<void> {
  await ClanModel.deleteOne({ _id, owner }).orFail(new Error('Клан не найден'));
}

export async function createClan(
  owner: string,
  name: string,
  session?: ClientSession,
): Promise<Clan> {
  const exists = await ClanModel.exists({
    name: { $regex: `^${escapeRegExp(name)}$`, $options: 'i' },
  });
  if (exists) {
    throw new ValidationError('Кто-то придумал это до тебя!');
  }

  // В типизации Mongoose ref-поля — populated-документы, но при записи принимают id.
  const createdClan = await ClanModel.insertOne(
    { owner, name, players: [owner] } as unknown as Partial<Clan>,
    session ? { session } : undefined,
  );

  return getClanById(createdClan._id.toString(), session);
}
