import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test';
import {
  CharacterClass,
  ContractTier,
  ContractType,
  DEFAULT_NOTIFICATION_SETTINGS,
  ItemComponent,
} from '@fwo/shared';
import { Types } from 'mongoose';
import * as characterApi from '@/api/character';
import arena from '@/arena';
import { AchievementService } from '@/arena/AchievementService/AchievementService';
import { CharModel } from '@/models/character';
import { applyCharacterUpdate } from '@/utils/applyCharacterUpdate';
import { keyedLock } from '@/utils/keyedLock';
import TestUtils from '@/utils/testUtils';
import { CharacterService } from './CharacterService';

type PersistCall = [query: any, options: any];

function capturePersistence(character: CharacterService): PersistCall[] {
  const calls: PersistCall[] = [];
  spyOn(character, 'persistUpdate').mockImplementation(async (query: any, options?: any) => {
    calls.push([query, options]);
    applyCharacterUpdate(character.charObj, query, { skipRelations: true });
    return character.charObj;
  });
  return calls;
}

async function loadCharacterWithStoredSettings(settings: Record<string, unknown>) {
  const charDoc = await TestUtils.createCharacter({ prof: CharacterClass.Warrior });
  const id = charDoc.id;
  const stored = charDoc.toObject({ minimize: false }) as Record<string, any>;
  stored.id = id;
  stored.notificationSettings = settings;

  TestUtils.resetCharacterCache();
  spyOn(characterApi, 'findCharacter').mockResolvedValue(stored as any);

  return CharacterService.getCharacterById(id);
}

describe('atomic character updates', () => {
  beforeEach(() => {
    TestUtils.resetCharacterCache();
  });

  afterEach(() => {
    mock.restore();
  });

  describe('CharacterResources', () => {
    it('addResources sends $inc operators for resources/components and returns levelUpInfo', async () => {
      const charDoc = await TestUtils.createCharacter({
        prof: CharacterClass.Warrior,
        gold: 10,
        exp: 0,
        bonus: 2,
        free: 1,
      });
      const character = arena.characters[charDoc.id];
      const calls = capturePersistence(character);

      const levelUpInfo = await character.resources.addResources({
        gold: 5,
        exp: 3000,
        bonus: 4,
        free: 3,
        components: { [ItemComponent.Wood]: 2 },
        vigor: 5,
      });

      expect(levelUpInfo).toEqual({
        leveledUp: true,
        oldLvl: 1,
        newLvl: 2,
        freeAdded: 10,
      });
      expect(calls).toHaveLength(1);
      const [query, options] = calls[0];
      expect(query.$inc).toEqual({
        gold: 5,
        exp: 3000,
        bonus: 34,
        free: 13,
        [`components.${ItemComponent.Wood}`]: 2,
      });
      expect(query.$set.vigor).toMatchObject({ energy: 105 });
      expect(query.$set.vigor.lastResetDate).toBeInstanceOf(Date);
      expect(options).toEqual({ session: undefined });

      expect(character.resources.gold).toBe(15);
      expect(character.resources.exp).toBe(3000);
      expect(character.resources.bonus).toBe(36);
      expect(character.resources.free).toBe(14);
      expect(character.resources.components.get(ItemComponent.Wood)).toBe(2);
      expect(character.resources.vigor.energy).toBe(105);
    });

    it('addResources does not mutate cache when persistUpdate rejects', async () => {
      const charDoc = await TestUtils.createCharacter({
        prof: CharacterClass.Warrior,
        gold: 10,
        exp: 0,
        bonus: 2,
        free: 1,
      });
      const character = arena.characters[charDoc.id];
      spyOn(character, 'persistUpdate').mockRejectedValue(new Error('db down'));

      await expect(
        character.resources.addResources({
          gold: 5,
          exp: 3000,
          components: { [ItemComponent.Wood]: 2 },
        }),
      ).rejects.toThrow('db down');

      expect(character.resources.gold).toBe(10);
      expect(character.resources.exp).toBe(0);
      expect(character.resources.bonus).toBe(2);
      expect(character.resources.free).toBe(1);
      expect(character.resources.components.get(ItemComponent.Wood)).toBeUndefined();
    });

    it('takeResources sends guard filter and negative $inc operators', async () => {
      const charDoc = await TestUtils.createCharacter({
        prof: CharacterClass.Warrior,
        gold: 100,
        free: 10,
        bonus: 4,
        components: new Map([[ItemComponent.Wood, 5]]),
      });
      const character = arena.characters[charDoc.id];
      const calls = capturePersistence(character);

      await character.resources.takeResources({
        gold: 20,
        free: 5,
        bonus: 3,
        components: { [ItemComponent.Wood]: 2 },
      });

      expect(calls).toHaveLength(1);
      const [query, options] = calls[0];
      expect(query.$inc).toEqual({
        gold: -20,
        free: -5,
        bonus: -3,
        [`components.${ItemComponent.Wood}`]: -2,
      });
      expect(options.filter).toEqual({
        gold: { $gte: 20 },
        free: { $gte: 5 },
        bonus: { $gte: 3 },
        [`components.${ItemComponent.Wood}`]: { $gte: 2 },
      });

      expect(character.resources.gold).toBe(80);
      expect(character.resources.free).toBe(5);
      expect(character.resources.bonus).toBe(1);
      expect(character.resources.components.get(ItemComponent.Wood)).toBe(3);
    });

    it('takeResources throws and leaves cache unchanged when conditional update misses', async () => {
      const charDoc = await TestUtils.createCharacter({
        prof: CharacterClass.Warrior,
        gold: 100,
        components: new Map([[ItemComponent.Wood, 5]]),
      });
      const character = arena.characters[charDoc.id];
      spyOn(character, 'persistUpdate').mockResolvedValue(null);

      await expect(
        character.resources.takeResources({
          gold: 20,
          components: { [ItemComponent.Wood]: 2 },
        }),
      ).rejects.toThrow('Недостаточно ресурсов');

      expect(character.resources.gold).toBe(100);
      expect(character.resources.components.get(ItemComponent.Wood)).toBe(5);
    });

    it('takeResources normalizes components and ignores service keys', async () => {
      const charDoc = await TestUtils.createCharacter({
        prof: CharacterClass.Warrior,
        components: new Map([[ItemComponent.Wood, 5]]),
      });
      const character = arena.characters[charDoc.id];
      const calls = capturePersistence(character);

      await character.resources.takeResources({
        components: { [ItemComponent.Wood]: 2, $__deferred: 999 } as any,
      });

      expect(calls).toHaveLength(1);
      const [query, options] = calls[0];
      expect(query.$inc).toEqual({ [`components.${ItemComponent.Wood}`]: -2 });
      expect(options.filter).toEqual({
        [`components.${ItemComponent.Wood}`]: { $gte: 2 },
      });
      expect(character.resources.components.get(ItemComponent.Wood)).toBe(3);
    });

    it('snapshot/restore preserve undefined vigor', async () => {
      const charDoc = await TestUtils.createCharacter({
        prof: CharacterClass.Warrior,
        gold: 10,
        components: new Map([[ItemComponent.Wood, 2]]),
      });
      const character = arena.characters[charDoc.id];
      (character.charObj as any).vigor = undefined;
      (character.charObj as any).gold = 10;

      const snapshot = character.resources.snapshot();
      expect(snapshot.vigor).toBeUndefined();

      (character.charObj as any).gold = 99;
      (character.charObj as any).vigor = { energy: 50, lastResetDate: new Date() };
      character.resources.restore(snapshot);

      expect(character.resources.gold).toBe(10);
      expect((character.charObj as any).vigor).toBeUndefined();
    });
  });

  describe('CharacterPerformance', () => {
    it('addStat uses $inc on statistics field and updates cache', async () => {
      const charDoc = await TestUtils.createCharacter({ prof: CharacterClass.Warrior });
      const character = arena.characters[charDoc.id];
      const calls = capturePersistence(character);

      await character.performance.addStat('wins', 5);

      expect(calls).toHaveLength(1);
      expect(calls[0][0]).toEqual({ $inc: { 'statistics.wins': 5 } });
      expect(character.performance.statistics.wins).toBe(5);
    });

    it('addGameStat sends $inc stats and $set psr in one update', async () => {
      const charDoc = await TestUtils.createCharacter({ prof: CharacterClass.Warrior });
      const character = arena.characters[charDoc.id];
      const calls = capturePersistence(character);

      await character.performance.addGameStat(
        { alive: false, kills: 2, winner: false, damage: 30, heal: 10 } as any,
        123,
      );

      expect(calls).toHaveLength(1);
      expect(calls[0][0]).toEqual({
        $inc: {
          'statistics.games': 1,
          'statistics.death': 1,
          'statistics.kills': 2,
          'statistics.damage': 30,
          'statistics.heal': 10,
        },
        $set: { psr: 123 },
      });
      expect(character.performance.psr).toBe(123);
      expect(character.performance.statistics).toMatchObject({
        games: 1,
        death: 1,
        kills: 2,
        damage: 30,
        heal: 10,
      });
    });

    it('addGameRun increments games/runs and decreases psr', async () => {
      const charDoc = await TestUtils.createCharacter({ prof: CharacterClass.Warrior, psr: 20 });
      const character = arena.characters[charDoc.id];
      const calls = capturePersistence(character);

      await character.performance.addGameRun();

      expect(calls).toHaveLength(1);
      expect(calls[0][0]).toEqual({
        $inc: { 'statistics.games': 1, 'statistics.runs': 1 },
        $set: { psr: 5 },
      });
      expect(character.performance.psr).toBe(5);
      expect(character.performance.statistics).toMatchObject({ games: 1, runs: 1 });
    });
  });

  describe('CharacterAttributes', () => {
    it('increaseAttributes sends $inc harks deltas and free deduction with guard', async () => {
      const charDoc = await TestUtils.createCharacter({
        prof: CharacterClass.Warrior,
        harks: { str: 20, dex: 20, wis: 20, int: 20, con: 20 },
        free: 10,
      });
      const character = arena.characters[charDoc.id];
      const calls = capturePersistence(character);

      const newHarks = { ...character.charObj.harks, str: 22 };
      await character.attributes.increaseAttributes(newHarks);

      expect(calls).toHaveLength(1);
      const [query, options] = calls[0];
      expect(query).toEqual({ $inc: { 'harks.str': 2, free: -2 } });
      expect(options.filter).toEqual({ free: { $gte: 2 } });
      expect(character.resources.free).toBe(8);
      expect(character.attributes.attributes.str).toBe(22);
    });

    it('increaseAttributes hits free guard and leaves cache unchanged', async () => {
      const charDoc = await TestUtils.createCharacter({
        prof: CharacterClass.Warrior,
        harks: { str: 20, dex: 20, wis: 20, int: 20, con: 20 },
        free: 1,
      });
      const character = arena.characters[charDoc.id];

      await expect(
        character.attributes.increaseAttributes({ ...character.charObj.harks, str: 22 }),
      ).rejects.toThrow('Недостаточно очков');

      expect(character.resources.free).toBe(1);
      expect(character.attributes.attributes.str).toBe(20);
    });

    it('increaseAttributes throws and leaves cache unchanged when conditional update misses', async () => {
      const charDoc = await TestUtils.createCharacter({
        prof: CharacterClass.Warrior,
        harks: { str: 20, dex: 20, wis: 20, int: 20, con: 20 },
        free: 1,
      });
      const character = arena.characters[charDoc.id];
      spyOn(character, 'persistUpdate').mockResolvedValue(null);

      await expect(
        character.attributes.increaseAttributes({ ...character.charObj.harks, str: 22 }),
      ).rejects.toThrow('Недостаточно очков');

      expect(character.resources.free).toBe(1);
      expect(character.attributes.attributes.str).toBe(20);
    });
  });

  describe('CharacterService learning guards', () => {
    it('learnMagic/learnSkill/learnPassiveSkill filter by expected previous level and bonus', async () => {
      const charDoc = await TestUtils.createCharacter({
        prof: CharacterClass.Warrior,
        bonus: 100,
      });
      const character = arena.characters[charDoc.id];
      const persistSpy = spyOn(character, 'persistUpdate').mockResolvedValue(character.charObj);

      await character.learnMagic('magicArrow', 1, 10);
      expect(persistSpy).toHaveBeenLastCalledWith(
        { $set: { 'magics.magicArrow': 1 }, $inc: { bonus: -10 } },
        { filter: { 'magics.magicArrow': { $in: [null, 0] }, bonus: { $gte: 10 } } },
      );

      await character.learnMagic('magicArrow', 2, 10);
      expect(persistSpy).toHaveBeenLastCalledWith(
        { $set: { 'magics.magicArrow': 2 }, $inc: { bonus: -10 } },
        { filter: { 'magics.magicArrow': 1, bonus: { $gte: 10 } } },
      );

      await character.learnSkill('parry', 1, 10);
      expect(persistSpy).toHaveBeenLastCalledWith(
        { $set: { 'skills.parry': 1 }, $inc: { bonus: -10 } },
        { filter: { 'skills.parry': { $in: [null, 0] }, bonus: { $gte: 10 } } },
      );

      await character.learnPassiveSkill('momentum', 1, 0);
      expect(persistSpy).toHaveBeenLastCalledWith(
        { $set: { 'passiveSkills.momentum': 1 } },
        { filter: { 'passiveSkills.momentum': { $in: [null, 0] } } },
      );
    });

    it('rejects stale duplicate learning even when bonus is sufficient', async () => {
      const charDoc = await TestUtils.createCharacter({
        prof: CharacterClass.Warrior,
        bonus: 1000,
      });
      const character = arena.characters[charDoc.id];

      await character.learnMagic('magicArrow', 1, 10);
      await expect(character.learnMagic('magicArrow', 1, 10)).rejects.toThrow(
        'Недостаточно очков бонусов',
      );

      await character.learnSkill('parry', 1, 10);
      await expect(character.learnSkill('parry', 1, 10)).rejects.toThrow('Не хватает бонусов');

      await character.learnPassiveSkill('momentum', 1, 10);
      await expect(character.learnPassiveSkill('momentum', 1, 10)).rejects.toThrow(
        'Не хватает бонусов',
      );
    });

    it('throws existing validation errors when conditional update returns null', async () => {
      const charDoc = await TestUtils.createCharacter({
        prof: CharacterClass.Warrior,
        bonus: 100,
      });
      const character = arena.characters[charDoc.id];
      spyOn(character, 'persistUpdate').mockResolvedValue(null);

      await expect(character.learnMagic('magicArrow', 1, 10)).rejects.toThrow(
        'Недостаточно очков бонусов',
      );
      await expect(character.learnSkill('parry', 1, 10)).rejects.toThrow('Не хватает бонусов');
      await expect(character.learnPassiveSkill('momentum', 1, 10)).rejects.toThrow(
        'Не хватает бонусов',
      );
    });
  });

  describe('updateCharacterIf', () => {
    it('applies _id and deleted guard after caller filter', async () => {
      const findSpy = spyOn(CharModel, 'findOneAndUpdate').mockResolvedValue(null as any);
      const query = { $set: { gold: 1 } };

      await characterApi.updateCharacterIf(
        'char-1',
        { _id: 'other-char', deleted: true, free: { $gte: 1 } } as any,
        query,
      );

      expect(findSpy).toHaveBeenCalledWith(
        { _id: 'char-1', deleted: false, free: { $gte: 1 } },
        query,
        { returnDocument: 'after', session: undefined },
      );
    });
  });

  describe('AchievementService', () => {
    it('claim throws and leaves cache unchanged when conditional update misses', async () => {
      const charDoc = await TestUtils.createCharacter({
        prof: CharacterClass.Warrior,
        gold: 100,
      });
      const character = arena.characters[charDoc.id];
      await character.performance.addStat('wins', 10);
      const goldBefore = character.resources.gold;
      const titlesBefore = [...character.charObj.unlockedTitles];
      const claimedBefore = [...character.charObj.claimedAchievements];

      spyOn(character, 'persistUpdate').mockResolvedValue(null);

      await expect(AchievementService.claim(character, 'arena_wins_10')).rejects.toThrow(
        'Награда уже получена',
      );

      expect(character.resources.gold).toBe(goldBefore);
      expect(character.charObj.unlockedTitles).toEqual(titlesBefore);
      expect(character.charObj.claimedAchievements).toEqual(claimedBefore);
    });
  });

  describe('CharacterQuests', () => {
    it('updateContractProgress writes dotted progress paths only for unclaimed contracts', async () => {
      const charDoc = await TestUtils.createCharacter({
        prof: CharacterClass.Warrior,
        contracts: [
          {
            type: ContractType.Damage,
            tier: ContractTier.EASY,
            goal: 10,
            progress: 5,
            claimed: false,
            gold: 100,
            exp: 100,
            components: {},
          },
          {
            type: ContractType.Damage,
            tier: ContractTier.EASY,
            goal: 10,
            progress: 5,
            claimed: true,
            gold: 100,
            exp: 100,
            components: {},
          },
        ],
      });
      const character = arena.characters[charDoc.id];
      const calls = capturePersistence(character);

      await (character.quests as any).updateContractProgress({ damage: 7 });

      expect(calls).toHaveLength(1);
      expect(calls[0][0]).toEqual({ $set: { 'contracts.0.progress': 10 } });
      expect(character.charObj.contracts[0].progress).toBe(10);
      expect(character.charObj.contracts[1].progress).toBe(5);
    });
  });

  describe('CharacterService penalty and notification settings', () => {
    it('updatePenalty persists plain entries without subdocument _id fields', async () => {
      const existingDate = new Date(Date.now() + 2 * 60_000);
      const charDoc = await TestUtils.createCharacter({
        prof: CharacterClass.Warrior,
        penalty: [
          {
            _id: new Types.ObjectId(),
            reason: 'clan_leave',
            date: existingDate,
          } as any,
        ],
      });
      const character = arena.characters[charDoc.id];
      const calls = capturePersistence(character);

      await character.updatePenalty('forest_death', 60);

      expect(calls).toHaveLength(1);
      const penalty = calls[0][0].$set.penalty;
      expect(penalty).toHaveLength(2);
      expect(penalty.find((entry: any) => entry.reason === 'clan_leave')).toEqual({
        reason: 'clan_leave',
        date: existingDate,
      });
      const created = penalty.find((entry: any) => entry.reason === 'forest_death');
      expect(created).toMatchObject({ reason: 'forest_death' });
      expect(created.date).toBeInstanceOf(Date);
      for (const entry of penalty) {
        expect(Object.keys(entry).sort()).toEqual(['date', 'reason']);
        expect('_id' in entry).toBe(false);
      }

      expect(character.charObj.penalty.map((entry) => entry.reason).sort()).toEqual([
        'clan_leave',
        'forest_death',
      ]);
      for (const entry of character.charObj.penalty as any[]) {
        if ('_id' in entry) {
          expect(entry._id).toBeInstanceOf(Types.ObjectId);
        }
      }

      const castQuery = CharModel.findOneAndUpdate({}, calls[0][0]);
      expect(() => castQuery.cast(CharModel)).not.toThrow();
      const castedUpdate = castQuery.getUpdate() as { $set?: { penalty?: unknown[] } } | null;
      expect(castedUpdate?.$set?.penalty).toHaveLength(2);
    });

    it('leaveClan persists clan_leave penalty and clears clan under character lock', async () => {
      const charDoc = await TestUtils.createCharacter({ prof: CharacterClass.Warrior });
      await TestUtils.createClan(charDoc);
      const character = arena.characters[charDoc.id];
      const calls: PersistCall[] = [];
      const lockSizes: number[] = [];
      spyOn(character, 'persistUpdate').mockImplementation(async (query: any, options?: any) => {
        lockSizes.push(keyedLock.size);
        calls.push([query, options]);
        applyCharacterUpdate(character.charObj, query, { skipRelations: true });
        return character.charObj;
      });

      await character.leaveClan();

      expect(lockSizes).toHaveLength(1);
      expect(lockSizes[0]).toBeGreaterThan(0);
      expect(calls).toHaveLength(1);
      const [query] = calls[0];
      expect(query.$unset).toEqual({ clan: '' });
      expect(query.$set.penalty).toEqual(
        expect.arrayContaining([expect.objectContaining({ reason: 'clan_leave' })]),
      );
      expect(character.charObj.clan).toBeUndefined();
    });

    it('updatePenalty runs under character lock', async () => {
      const charDoc = await TestUtils.createCharacter({ prof: CharacterClass.Warrior });
      const character = arena.characters[charDoc.id];
      const lockSizes: number[] = [];
      spyOn(character, 'persistUpdate').mockImplementation(async (query: any) => {
        lockSizes.push(keyedLock.size);
        applyCharacterUpdate(character.charObj, query, { skipRelations: true });
        return character.charObj;
      });

      await character.updatePenalty('forest_death', 60);

      expect(lockSizes).toHaveLength(1);
      expect(lockSizes[0]).toBeGreaterThan(0);
    });

    it('syncFromDocument normalizes penalty entries to plain reason/date objects', async () => {
      const charDoc = await TestUtils.createCharacter({ prof: CharacterClass.Warrior });
      const character = arena.characters[charDoc.id];
      const existingDate = new Date(Date.now() + 60_000);

      (character as any).syncFromDocument({
        penalty: [{ _id: new Types.ObjectId(), reason: 'clan_request', date: existingDate }],
      });

      expect(character.charObj.penalty).toHaveLength(1);
      const entry = character.charObj.penalty[0] as any;
      expect(entry.reason).toBe('clan_request');
      expect(entry.date).toBeInstanceOf(Date);
      expect(entry.date.getTime()).toBe(existingDate.getTime());
      if ('_id' in entry) {
        expect(entry._id).toBeInstanceOf(Types.ObjectId);
      }
    });

    it('setNotificationSettings sends dotted $set for provided keys only', async () => {
      const charDoc = await TestUtils.createCharacter({ prof: CharacterClass.Warrior });
      const character = arena.characters[charDoc.id];
      const calls = capturePersistence(character);

      await character.setNotificationSettings({ gameEnd: true });

      expect(calls).toHaveLength(1);
      expect(calls[0][0]).toEqual({ $set: { 'notificationSettings.gameEnd': true } });
      expect(character.charObj.notificationSettings).toMatchObject({
        gameStart: true,
        gameEnd: true,
        afkWarning: false,
        dailyRewards: false,
        levelUp: false,
      });
    });

    it('fills default notification settings for legacy characters with partial stored settings', async () => {
      const character = await loadCharacterWithStoredSettings({ gameEnd: true });

      const expected = { ...DEFAULT_NOTIFICATION_SETTINGS, gameEnd: true };
      expect(character.charObj.notificationSettings).toEqual(expected);
      expect(character.toObject().notificationSettings).toEqual(expected);
    });

    it('setNotificationSettings keeps defaults for legacy partial characters and writes dotted keys', async () => {
      const character = await loadCharacterWithStoredSettings({ gameEnd: true });
      const calls = capturePersistence(character);

      await character.setNotificationSettings({ gameEnd: true });

      expect(calls).toHaveLength(1);
      expect(calls[0][0]).toEqual({ $set: { 'notificationSettings.gameEnd': true } });
      expect(character.charObj.notificationSettings).toEqual({
        ...DEFAULT_NOTIFICATION_SETTINGS,
        gameEnd: true,
      });
    });

    it('syncFromDocument stores components fallback as Map for toObject and validateResources', async () => {
      const charDoc = await TestUtils.createCharacter({ prof: CharacterClass.Warrior });
      const character = arena.characters[charDoc.id];
      (character.charObj as any).components = {};

      (character as any).syncFromDocument({
        components: { [ItemComponent.Wood]: 3 },
      });

      expect(character.charObj.components).toBeInstanceOf(Map);
      expect(character.charObj.components.get(ItemComponent.Wood)).toBe(3);
      expect(character.toObject().components[ItemComponent.Wood]).toBe(3);
      expect(() =>
        character.resources.validateResources({ components: { [ItemComponent.Wood]: 4 } }),
      ).toThrow('Недостаточно компонентов');
      expect(() =>
        character.resources.validateResources({ components: { [ItemComponent.Wood]: 3 } }),
      ).not.toThrow();
    });

    it('syncFromDocument fills defaults for partial notificationSettings', async () => {
      const charDoc = await TestUtils.createCharacter({ prof: CharacterClass.Warrior });
      const character = arena.characters[charDoc.id];

      (character as any).syncFromDocument({
        notificationSettings: {
          gameStart: false,
          gameEnd: true,
          afkWarning: undefined,
        },
      });

      expect(character.charObj.notificationSettings).toEqual({
        ...DEFAULT_NOTIFICATION_SETTINGS,
        gameStart: false,
        gameEnd: true,
      });
    });

    it('NotificationService uses default notification settings for partial character settings', async () => {
      const charDoc = await TestUtils.createCharacter({ prof: CharacterClass.Warrior });
      const character = arena.characters[charDoc.id];
      character.charObj.notificationSettings = { afkWarning: true } as any;

      process.env.BOT_TOKEN ??= 'test';
      const { NotificationService } = await import('@/services/NotificationService');
      const shouldSend = (NotificationService as any).shouldSendNotification.bind(
        NotificationService,
      );

      expect(shouldSend(character, 'gameStart')).toBe(true);
      expect(shouldSend(character, 'gameEnd')).toBe(false);
      expect(shouldSend(character, 'afkWarning')).toBe(true);
    });

    it('setNotificationSettings skips persistUpdate when nothing is provided', async () => {
      const charDoc = await TestUtils.createCharacter({ prof: CharacterClass.Warrior });
      const character = arena.characters[charDoc.id];
      const calls = capturePersistence(character);

      await character.setNotificationSettings({});

      expect(calls).toHaveLength(0);
    });

    it('mongoose keeps dotted notificationSettings keys when casting the update', () => {
      const query = CharModel.findOneAndUpdate(
        {},
        { $set: { 'notificationSettings.gameEnd': true } },
      );
      query.cast(CharModel);

      expect(query.getUpdate()).toEqual({
        $set: { 'notificationSettings.gameEnd': true },
      });
    });
  });

  describe('CharacterInventory', () => {
    it('add/equip/unequip/remove send atomic operators for items and equipment', async () => {
      const charDoc = await TestUtils.createCharacter({ prof: CharacterClass.Warrior });
      const character = arena.characters[charDoc.id];
      const item = await TestUtils.createItem({ wear: 'body' as any });
      const calls = capturePersistence(character);

      await character.inventory.addItem(item);
      expect(calls[0][0]).toEqual({ $push: { items: item._id } });
      expect(character.inventory.items.some((i) => i._id.equals(item._id))).toBe(true);

      await character.inventory.equipItem(item.id);
      expect(calls[1][0]).toEqual({ $set: { [`equipment.${item.wear}`]: item._id } });
      expect(character.inventory.equipment.get(item.wear)?._id.equals(item._id)).toBe(true);

      await character.inventory.unEquipItem(item.id);
      expect(calls[2][0]).toEqual({ $unset: { [`equipment.${item.wear}`]: '' } });
      expect(character.inventory.equipment.has(item.wear)).toBe(false);

      const removed = await character.inventory.removeItem(item.id);
      expect(calls[3][0]).toEqual({ $pull: { items: item._id } });
      expect(calls[3][1]).toEqual({
        session: undefined,
        filter: { items: item.id },
      });
      expect(removed?._id.equals(item._id)).toBe(true);
      expect(character.inventory.items.some((i) => i._id.equals(item._id))).toBe(false);
    });

    it('removeItem is a guarded no-op when item is missing from storage', async () => {
      const charDoc = await TestUtils.createCharacter({ prof: CharacterClass.Warrior });
      const character = arena.characters[charDoc.id];
      const item = await TestUtils.createItem({ wear: 'body' as any });
      await character.inventory.addItem(item);
      const persistSpy = spyOn(character, 'persistUpdate').mockResolvedValue(null);

      await expect(character.inventory.removeItem(item.id)).rejects.toThrow('Предмет не найден');

      expect(persistSpy).toHaveBeenCalledWith(
        { $pull: { items: item._id } },
        { session: undefined, filter: { items: item.id } },
      );
      expect(character.inventory.items.some((i) => i._id.equals(item._id))).toBe(true);
    });

    it('inventory mutations run under character lock', async () => {
      const charDoc = await TestUtils.createCharacter({ prof: CharacterClass.Warrior });
      const character = arena.characters[charDoc.id];
      const item = await TestUtils.createItem({ wear: 'body' as any });
      const lockSizes: number[] = [];
      spyOn(character, 'persistUpdate').mockImplementation(async (query: any) => {
        lockSizes.push(keyedLock.size);
        applyCharacterUpdate(character.charObj, query, { skipRelations: true });
        return character.charObj;
      });

      await character.inventory.addItem(item);
      await character.inventory.equipItem(item.id);
      await character.inventory.unEquipItem(item.id);
      await character.inventory.removeItem(item.id);

      expect(lockSizes).toHaveLength(4);
      expect(lockSizes.every((size) => size > 0)).toBe(true);
    });
  });
});
