import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test';
import { clanLvlCost, monstersClanName } from '@fwo/shared';
import mongoose, { Types } from 'mongoose';
import arena from '@/arena';
import { CharacterService } from '@/arena/CharacterService';
import ValidationError from '@/arena/errors/ValidationError';
import { type Clan, ClanModel } from '@/models/clan';
import TestUtils from '@/utils/testUtils';
import { ClanService } from './ClanService';

const transactionSession = {} as any;

const makePopulatedClan = (ownerDoc: { _id: Types.ObjectId; id: string }, name: string): Clan => {
  const clanId = new Types.ObjectId();
  return {
    _id: clanId,
    id: clanId.toString(),
    name,
    logo: { moderated: false, type: '', data: Buffer.alloc(0) },
    gold: 0,
    lvl: 1,
    owner: ownerDoc as unknown as Clan['owner'],
    players: [ownerDoc as unknown as Clan['owner']],
    requests: [],
    forge: { lvl: 1 },
    maxPlayers: 2,
    hasEmptySlot: true,
    isForgeActive: false,
  };
};

const mockFindByIdQuery = (clan: Clan) => {
  const sessionCalls: unknown[] = [];
  const populateOptions: unknown[] = [];
  const query = Promise.resolve({ toObject: () => clan }) as Promise<{ toObject: () => Clan }> & {
    session: (session: unknown) => unknown;
  };
  query.session = (session: unknown) => {
    sessionCalls.push(session);
    return query;
  };

  const chain = {
    orFail: () => ({
      populate: (first: unknown) => {
        populateOptions.push(first);
        return {
          populate: (second: unknown) => {
            populateOptions.push(second);
            return {
              populate: (third: unknown) => {
                populateOptions.push(third);
                return query;
              },
            };
          },
        };
      },
    }),
  };

  return { chain, sessionCalls, populateOptions };
};

describe('ClanService.createClan', () => {
  let transactionSpy: ReturnType<typeof spyOn>;

  beforeEach(() => {
    transactionSpy = spyOn(mongoose.connection, 'transaction').mockImplementation((async (
      fn: (session: any) => Promise<unknown>,
    ) => fn(transactionSession)) as never);
  });

  afterEach(() => {
    mock.restore();
    arena.clans.clear();
  });

  it('creates a clan inside a transaction, deducts gold, joins clan, and caches it', async () => {
    const charDoc = await TestUtils.createCharacter({ gold: 500 });
    const char = new CharacterService(charDoc.toObject({ minimize: false, virtuals: true }));
    const persistSpy = TestUtils.mockPersistence(char);
    arena.characters[char.id] = char;
    const created = makePopulatedClan(charDoc, 'Alpha');

    const existsSpy = spyOn(ClanModel, 'exists').mockResolvedValue(null);
    const insertSpy = spyOn(ClanModel, 'insertOne').mockResolvedValue({
      _id: created._id,
    } as never);
    const { chain, sessionCalls, populateOptions } = mockFindByIdQuery(created);
    const findByIdSpy = spyOn(ClanModel, 'findById').mockReturnValue(chain as never);

    const result = await ClanService.createClan(char.id, 'Alpha');

    expect(transactionSpy).toHaveBeenCalledTimes(1);
    expect(existsSpy).toHaveBeenCalledWith({
      name: { $regex: '^Alpha$', $options: 'i' },
    });
    expect(insertSpy).toHaveBeenCalledWith(
      { owner: char.id, name: 'Alpha', players: [char.id] },
      { session: transactionSession },
    );
    expect(findByIdSpy).toHaveBeenCalledWith(created.id);
    expect(sessionCalls).toEqual([transactionSession]);
    expect(populateOptions).toEqual([
      { path: 'players', ordered: true },
      { path: 'requests', ordered: true },
      { path: 'owner', ordered: true },
    ]);
    expect(result.name).toBe('Alpha');
    expect(result.owner).toBe(char.id);
    expect(result.players).toEqual([char.id]);
    expect(persistSpy.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(
      persistSpy.mock.calls.every(([, options]: any[]) => options?.session === transactionSession),
    ).toBe(true);
    expect(char.resources.gold).toBe(500 - clanLvlCost[0]);
    expect(char.clan?.id).toBe(created.id);
    expect(char.toObject().clan?.id).toBe(created.id);
    expect(arena.clans.get(created.id)).toBe(created);
  });

  it('passes session options to ClanModel.insertOne without treating them as a document', async () => {
    const charDoc = await TestUtils.createCharacter({ gold: 500 });
    const char = new CharacterService(charDoc.toObject({ minimize: false, virtuals: true }));
    TestUtils.mockPersistence(char);
    arena.characters[char.id] = char;
    const created = makePopulatedClan(charDoc, 'SessionClan');

    spyOn(ClanModel, 'exists').mockResolvedValue(null);
    const { chain } = mockFindByIdQuery(created);
    spyOn(ClanModel, 'findById').mockReturnValue(chain as never);
    const saveSpy = spyOn(
      ClanModel.prototype as unknown as { $save: () => Promise<unknown> },
      '$save',
    ).mockImplementation(function (this: unknown) {
      return Promise.resolve(this);
    } as never);

    const result = await ClanService.createClan(char.id, 'SessionClan');

    expect(saveSpy).toHaveBeenCalledTimes(1);
    expect(saveSpy).toHaveBeenCalledWith({ session: transactionSession });
    expect(result.name).toBe('SessionClan');
    expect(result.owner).toBe(char.id);
    expect(char.clan?.id).toBe(created.id);
  });

  it('throws ValidationError and does not deduct gold when name already exists', async () => {
    const charDoc = await TestUtils.createCharacter({ gold: 500 });
    const char = arena.characters[charDoc.id];

    spyOn(ClanModel, 'exists').mockResolvedValue({ _id: new Types.ObjectId() } as never);
    const insertSpy = spyOn(ClanModel, 'insertOne');

    const err = await ClanService.createClan(char.id, 'Alpha').catch((e) => e);

    expect(err).toBeInstanceOf(ValidationError);
    expect(err.message).toBe('Кто-то придумал это до тебя!');
    expect(insertSpy).not.toHaveBeenCalled();
    expect(char.resources.gold).toBe(500);
    expect(char.clan).toBeUndefined();
  });

  it('throws ValidationError and does not start transaction when character has insufficient gold', async () => {
    const charDoc = await TestUtils.createCharacter({ gold: clanLvlCost[0] - 1 });
    const char = arena.characters[charDoc.id];

    const existsSpy = spyOn(ClanModel, 'exists');
    const insertSpy = spyOn(ClanModel, 'insertOne');

    const err = await ClanService.createClan(char.id, 'Alpha').catch((e) => e);

    expect(err).toBeInstanceOf(ValidationError);
    expect(err.message).toBe('Недостаточно золота');
    expect(transactionSpy).not.toHaveBeenCalled();
    expect(existsSpy).not.toHaveBeenCalled();
    expect(insertSpy).not.toHaveBeenCalled();
    expect(char.resources.gold).toBe(clanLvlCost[0] - 1);
  });

  it('rejects reserved clan names case-insensitively without touching DB or gold', async () => {
    const charDoc = await TestUtils.createCharacter({ gold: 500 });
    const char = arena.characters[charDoc.id];

    const existsSpy = spyOn(ClanModel, 'exists');

    const err = await ClanService.createClan(char.id, monstersClanName.toLowerCase()).catch(
      (e) => e,
    );

    expect(err).toBeInstanceOf(ValidationError);
    expect(err.message).toBe('Недопустимое название клана');
    expect(transactionSpy).not.toHaveBeenCalled();
    expect(existsSpy).not.toHaveBeenCalled();
    expect(char.resources.gold).toBe(500);
  });

  it('rejects creating a clan if character is already in a clan', async () => {
    const charDoc = await TestUtils.createCharacter({ gold: 500 });
    const char = arena.characters[charDoc.id];
    char.charObj.clan = makePopulatedClan(charDoc, 'Existing');

    const existsSpy = spyOn(ClanModel, 'exists');

    const err = await ClanService.createClan(char.id, 'NewClan').catch((e) => e);

    expect(err).toBeInstanceOf(ValidationError);
    expect(err.message).toBe('Вы уже состоите в клане');
    expect(transactionSpy).not.toHaveBeenCalled();
    expect(existsSpy).not.toHaveBeenCalled();
    expect(char.resources.gold).toBe(500);
  });

  it('restores in-memory gold and clan if transaction fails after taking resources', async () => {
    const charDoc = await TestUtils.createCharacter({ gold: 500 });
    const char = new CharacterService(charDoc.toObject({ minimize: false, virtuals: true }));
    TestUtils.mockPersistence(char);
    arena.characters[char.id] = char;
    const created = makePopulatedClan(charDoc, 'RaceClan');

    spyOn(ClanModel, 'exists').mockResolvedValue(null);
    spyOn(ClanModel, 'insertOne').mockResolvedValue({ _id: created._id } as never);
    const { chain } = mockFindByIdQuery(created);
    spyOn(ClanModel, 'findById').mockReturnValue(chain as never);
    spyOn(char, 'joinClan').mockRejectedValue(new Error('DB write error'));

    await expect(ClanService.createClan(char.id, 'RaceClan')).rejects.toThrow('DB write error');

    expect(char.resources.gold).toBe(500);
    expect(char.clan).toBeUndefined();
    expect(arena.clans.has(created.id)).toBe(false);
  });

  it('resets cached gold and clan before retrying the transaction callback', async () => {
    const charDoc = await TestUtils.createCharacter({ gold: 500 });
    const char = new CharacterService(charDoc.toObject({ minimize: false, virtuals: true }));
    const persistSpy = TestUtils.mockPersistence(char);
    arena.characters[char.id] = char;
    const created = makePopulatedClan(charDoc, 'RetryClan');

    spyOn(ClanModel, 'exists').mockResolvedValue(null);
    const { chain, sessionCalls } = mockFindByIdQuery(created);
    spyOn(ClanModel, 'findById').mockReturnValue(chain as never);

    const createStates: Array<{ gold: number; clan: unknown }> = [];
    const insertSpy = spyOn(ClanModel, 'insertOne').mockImplementation((async () => {
      createStates.push({ gold: char.resources.gold, clan: char.clan });
      return { _id: created._id };
    }) as never);

    let attempts = 0;
    transactionSpy.mockImplementation((async (fn: (session: any) => Promise<unknown>) => {
      const runCallback = () => {
        attempts += 1;
        return fn(transactionSession);
      };
      const result = await runCallback();
      // Первый колбэк уже изменил кэш, но транзакция откатилась — драйвер повторяет колбэк.
      if (attempts === 1) {
        return runCallback();
      }
      return result;
    }) as never);

    const result = await ClanService.createClan(char.id, 'RetryClan');

    expect(attempts).toBe(2);
    expect(insertSpy).toHaveBeenCalledTimes(2);
    expect(
      insertSpy.mock.calls.every(
        ([doc, options]: any[]) =>
          doc?.owner === char.id && options?.session === transactionSession,
      ),
    ).toBe(true);
    expect(sessionCalls).toEqual([transactionSession, transactionSession]);
    expect(createStates).toEqual([
      { gold: 500, clan: undefined },
      { gold: 500, clan: undefined },
    ]);
    expect(result.name).toBe('RetryClan');
    expect(char.resources.gold).toBe(500 - clanLvlCost[0]);
    expect(char.clan?.id).toBe(created.id);
    expect(
      persistSpy.mock.calls.every(([, options]: any[]) => options?.session === transactionSession),
    ).toBe(true);
    expect(arena.clans.get(created.id)).toBe(created);
  });
});
