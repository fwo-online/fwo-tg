import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test';
import { clanLvlCost, monstersClanName } from '@fwo/shared';
import { Types } from 'mongoose';
import arena from '@/arena';
import ValidationError from '@/arena/errors/ValidationError';
import { type Clan, ClanModel } from '@/models/clan';
import TestUtils from '@/utils/testUtils';
import { ClanService } from './ClanService';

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

describe('ClanService.createClan', () => {
  afterEach(() => {
    mock.restore();
    arena.clans.clear();
  });

  it('creates a clan, deducts gold, joins clan, and caches it', async () => {
    const charDoc = await TestUtils.createCharacter({ gold: 500 });
    const char = arena.characters[charDoc.id];
    char.charObj = charDoc.toObject({ minimize: false, virtuals: true });
    const created = makePopulatedClan(charDoc, 'Alpha');

    const existsSpy = spyOn(ClanModel, 'exists').mockResolvedValue(null);
    spyOn(ClanModel, 'create').mockResolvedValue({ _id: created._id } as never);
    spyOn(ClanModel, 'findById').mockReturnValue({
      orFail: () => ({
        populate: () => ({
          populate: () => ({
            populate: () => Promise.resolve({ toObject: () => created }),
          }),
        }),
      }),
    } as never);

    const result = await ClanService.createClan(char.id, 'Alpha');

    expect(existsSpy).toHaveBeenCalledWith({
      name: { $regex: '^Alpha$', $options: 'i' },
    });
    expect(result.name).toBe('Alpha');
    expect(result.owner).toBe(char.id);
    expect(result.players).toEqual([char.id]);
    expect(char.resources.gold).toBe(500 - clanLvlCost[0]);
    expect(char.clan?.id).toBe(created.id);
    expect(char.toObject().clan?.id).toBe(created.id);
    expect(arena.clans.get(created.id)).toBe(created);
  });

  it('throws ValidationError and does not deduct gold when name already exists', async () => {
    const charDoc = await TestUtils.createCharacter({ gold: 500 });
    const char = arena.characters[charDoc.id];

    spyOn(ClanModel, 'exists').mockResolvedValue({ _id: new Types.ObjectId() } as never);
    const createSpy = spyOn(ClanModel, 'create');

    const err = await ClanService.createClan(char.id, 'Alpha').catch((e) => e);

    expect(err).toBeInstanceOf(ValidationError);
    expect(err.message).toBe('Кто-то придумал это до тебя!');
    expect(createSpy).not.toHaveBeenCalled();
    expect(char.resources.gold).toBe(500);
    expect(char.clan).toBeUndefined();
  });

  it('throws ValidationError and does not create clan when character has insufficient gold', async () => {
    const charDoc = await TestUtils.createCharacter({ gold: clanLvlCost[0] - 1 });
    const char = arena.characters[charDoc.id];

    const existsSpy = spyOn(ClanModel, 'exists');
    const createSpy = spyOn(ClanModel, 'create');

    const err = await ClanService.createClan(char.id, 'Alpha').catch((e) => e);

    expect(err).toBeInstanceOf(ValidationError);
    expect(err.message).toBe('Недостаточно золота');
    expect(existsSpy).not.toHaveBeenCalled();
    expect(createSpy).not.toHaveBeenCalled();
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
    expect(existsSpy).not.toHaveBeenCalled();
    expect(char.resources.gold).toBe(500);
  });

  it('rolls back created clan if taking gold fails after DB creation', async () => {
    const charDoc = await TestUtils.createCharacter({ gold: 500 });
    const char = arena.characters[charDoc.id];
    const created = makePopulatedClan(charDoc, 'RaceClan');

    spyOn(ClanModel, 'exists').mockResolvedValue(null);
    spyOn(ClanModel, 'create').mockResolvedValue({ _id: created._id } as never);
    spyOn(ClanModel, 'findById').mockReturnValue({
      orFail: () => ({
        populate: () => ({
          populate: () => ({
            populate: () => Promise.resolve({ toObject: () => created }),
          }),
        }),
      }),
    } as never);
    const deleteSpy = spyOn(ClanModel, 'deleteOne').mockReturnValue({
      orFail: () => Promise.resolve({ deletedCount: 1 }),
    } as never);
    spyOn(char.resources, 'takeResources').mockRejectedValue(
      new ValidationError('Недостаточно золота'),
    );

    await expect(ClanService.createClan(char.id, 'RaceClan')).rejects.toThrow(
      'Недостаточно золота',
    );

    expect(deleteSpy).toHaveBeenCalledWith({ _id: created.id, owner: char.id });
    expect(arena.clans.has(created.id)).toBe(false);
    expect(char.clan).toBeUndefined();
  });

  it('maps Mongo duplicate key error on owner to ValidationError without losing gold', async () => {
    const charDoc = await TestUtils.createCharacter({ gold: 500 });
    const char = arena.characters[charDoc.id];

    spyOn(ClanModel, 'exists').mockResolvedValue(null);
    spyOn(ClanModel, 'create').mockRejectedValue({
      code: 11000,
      keyPattern: { owner: 1 },
    });

    const err = await ClanService.createClan(char.id, 'Alpha').catch((e) => e);

    expect(err).toBeInstanceOf(ValidationError);
    expect(err.message).toBe('Вы уже владеете кланом');
    expect(char.resources.gold).toBe(500);
  });
});
