import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test';
import {
  ContractTier,
  ContractType,
  ForestEventAction,
  ForestEventType,
  getForestRewardMultiplier,
  ItemComponent,
} from '@fwo/shared';
import mongoose from 'mongoose';
import type { ClientSession } from 'mongoose';
import arena from '@/arena';
import { expToLevel } from '@/arena/CharacterService/utils/calculateLvl';
import type GameService from '@/arena/GameService';
import { ForestRewardService } from '@/arena/RewardService';
import TestUtils from '@/utils/testUtils';
import { ForestService } from './ForestService';

const session = {} as any;

const mockTransaction = () =>
  spyOn(mongoose.connection, 'transaction').mockImplementation(async (fn: any) => fn(session));

describe('ForestService', () => {
  beforeEach(() => {
    TestUtils.mockRandom();
  });

  afterEach(() => {
    TestUtils.restoreRandom();
    mock.restore();
  });

  describe('createForest', () => {
    it('should create forest for character', async () => {
      const { forestService, character } = await TestUtils.createForest();

      expect(forestService).toBeInstanceOf(ForestService);
      expect(character.forestID).toBe(forestService.id);
      expect(arena.forests[forestService.id]).toBe(forestService);
    });
  });

  describe('events', () => {
    describe('wolf event', () => {
      it('should handle PassBy action', async () => {
        TestUtils.mockRandom(0.1);
        const { forestService } = await TestUtils.createForest();

        await forestService.createEvent(ForestEventType.Wolf);

        const result = await forestService.handleEventAction(ForestEventAction.Sneak);

        expect(result.success).toBe(true);
        expect(result.message).toContain('прокрался');
      });

      it('should handle Sneak action - success', async () => {
        const { forestService } = await TestUtils.createForest({
          harks: { str: 10, dex: 100, wis: 10, int: 10, con: 10 },
        });

        await forestService.createEvent(ForestEventType.Wolf);

        // Mock high roll for success
        TestUtils.mockRandom(0.1);
        const result = await forestService.handleEventAction(ForestEventAction.Sneak);

        expect(result.success).toBe(true);
        expect(result.message).toContain('прокрался');
      });

      it.skip('should handle Sneak action - fail triggers battle', async () => {
        const { forestService } = await TestUtils.createForest({
          harks: { str: 10, dex: 1, wis: 10, int: 10, con: 10 },
        });

        // Mock startBattle to avoid game creation
        spyOn(forestService, 'startBattle').mockImplementation(() => Promise.resolve());

        await forestService.createEvent(ForestEventType.Wolf);

        // Mock low dex, high roll for failure
        TestUtils.mockRandom(0.99);
        const result = await forestService.handleEventAction(ForestEventAction.Sneak);

        expect(result.success).toBe(false);
      });

      // it.skip('should handle AttackWolf action', async () => {
      //   const { forestService } = await TestUtils.createForest();

      //   // Mock startBattle to avoid game creation
      //   spyOn(forestService, 'startBattle').mockImplementation(() => Promise.resolve());

      //   await forestService.createEvent(ForestEventType.Wolf);

      //   const result = await forestService.handleEventAction(ForestEventAction.AttackWolf);

      //   expect(result.success).toBe(true);
      // });
    });

    describe('campfire event', () => {
      it('should handle PassBy action', async () => {
        const { forestService } = await TestUtils.createForest();

        await forestService.createEvent(ForestEventType.Campfire);

        const result = await forestService.handleEventAction(ForestEventAction.PassBy);

        expect(result.success).toBe(true);
        expect(result.message).toContain('прошёл мимо');
      });

      it('should handle Rest action and heal player', async () => {
        const { forestService } = await TestUtils.createForest();

        const baseHp = forestService.player.stats.val('base.hp');
        // Reduce player HP to half of base HP
        const reducedHp = Math.floor(baseHp / 2);
        forestService.player.stats.set('hp', reducedHp);

        await forestService.createEvent(ForestEventType.Campfire);

        const result = await forestService.handleEventAction(ForestEventAction.Rest);

        expect(result.success).toBe(true);
        expect(result.reward?.hp).toBeGreaterThan(0);
        expect(result.reward?.hp).toBeLessThanOrEqual(Math.floor(baseHp * 0.5));
      });
    });

    describe('chest event', () => {
      it('should handle PassBy action', async () => {
        const { forestService } = await TestUtils.createForest();

        await forestService.createEvent(ForestEventType.Chest);

        const result = await forestService.handleEventAction(ForestEventAction.PassBy);

        expect(result.success).toBe(true);
        expect(result.message).toContain('прошёл мимо');
      });

      it('should handle OpenChest action and give gold', async () => {
        const { forestService } = await TestUtils.createForest();

        await forestService.createEvent(ForestEventType.Chest);

        // Mock random > 0.1 to avoid enemy spawn
        TestUtils.mockRandom(0.5);
        const result = await forestService.handleEventAction(ForestEventAction.OpenChest);

        expect(result.success).toBe(true);
        expect(result.reward?.gold).toBeGreaterThan(0);
      });
    });
  });

  describe('endForest', () => {
    it('should start escaping', async () => {
      const { forestService } = await TestUtils.createForest();

      await forestService.exitForest();

      expect(forestService.escaping).toBe(true);
    });

    it('should block forest on death', async () => {
      const { forestService, character } = await TestUtils.createForest();
      mockTransaction();

      await forestService.endForest('death');

      expect(character.forestID).toBe('');
      expect(character.getPenaltyDate('forest_death')).toBeDate();
    });

    it('should perform character writes inside transaction and emit end after commit', async () => {
      const { forestService, character } = await TestUtils.createForest();
      let transactionActive = false;
      const transactionSpy = spyOn(mongoose.connection, 'transaction').mockImplementation(
        async (fn: any) => {
          transactionActive = true;
          try {
            return await fn(session);
          } finally {
            transactionActive = false;
          }
        },
      );
      const persistSpy = TestUtils.mockPersistence(character);
      const basePersist = persistSpy.getMockImplementation();
      const writesInsideTransaction: boolean[] = [];
      persistSpy.mockImplementation(async (query: any, options?: any) => {
        writesInsideTransaction.push(transactionActive);
        return (await basePersist?.(query, options)) ?? null;
      });
      let endDuringTransaction: boolean | undefined;
      const endListener = mock(() => {
        endDuringTransaction = transactionActive;
      });
      forestService.once('end', endListener);
      const staticEndListener = mock();
      ForestService.emitter.once('end', staticEndListener);

      await forestService.endForest('death');

      expect(transactionSpy).toHaveBeenCalledTimes(1);
      expect(persistSpy).toHaveBeenCalled();
      expect(writesInsideTransaction.length).toBeGreaterThan(0);
      expect(writesInsideTransaction.every(Boolean)).toBe(true);
      for (const call of persistSpy.mock.calls as any[]) {
        expect(call[1]).toEqual({ session });
      }
      expect(endListener).toHaveBeenCalledTimes(1);
      expect(staticEndListener).toHaveBeenCalledTimes(1);
      expect(endDuringTransaction).toBe(false);
    });

    it('should restore character cache and not emit end when transaction fails', async () => {
      const { forestService, character, forest } = await TestUtils.createForest({
        contracts: [
          {
            type: ContractType.ForestLocations,
            tier: ContractTier.EASY,
            goal: 5,
            progress: 1,
            claimed: false,
            gold: 100,
            exp: 100,
            components: {},
          },
        ],
      });
      forest.events.push({
        type: ForestEventType.Wolf,
        resolved: true,
        escaping: false,
        createdAt: new Date(),
        expiresAt: new Date(),
      });
      TestUtils.mockPersistence(character);
      forestService.player.stats.collect.exp = 100;

      const transactionSpy = mockTransaction();
      const baseUpdate = character.quests.updateForestContractProgress.bind(character.quests);
      spyOn(character.quests, 'updateForestContractProgress').mockImplementation(
        async (resolvedCount: number, txSession?: ClientSession) => {
          await baseUpdate(resolvedCount, txSession);
          throw new Error('contracts failed');
        },
      );
      const endListener = mock();
      forestService.once('end', endListener);
      const staticEndListener = mock();
      ForestService.emitter.once('end', staticEndListener);

      const expBefore = character.resources.exp;
      const bonusBefore = character.resources.bonus;
      const contractsBefore = character.charObj.contracts.map((p) => p.progress);

      await expect(forestService.endForest('death')).rejects.toThrow('contracts failed');
      ForestService.emitter.off('end', staticEndListener);

      expect(transactionSpy).toHaveBeenCalledTimes(1);
      expect(character.charObj.penalty).toEqual([]);
      expect(character.getPenaltyDate('forest_death')).toBe(false);
      expect(character.charObj.lastForest).toBeNull();
      expect(character.resources.exp).toBe(expBefore);
      expect(character.resources.bonus).toBe(bonusBefore);
      expect(character.charObj.contracts.map((p) => p.progress)).toEqual(contractsBefore);
      expect(endListener).not.toHaveBeenCalled();
      expect(staticEndListener).not.toHaveBeenCalled();
    });
  });

  describe('getAvailableActions', () => {
    it('should return correct actions for wolf event', async () => {
      const { forestService } = await TestUtils.createForest();

      await forestService.createEvent(ForestEventType.Wolf);

      const actions = forestService.getStatus().currentEvent?.availableActions;
      expect(actions).toContain(ForestEventAction.Sneak);
      expect(actions).toContain(ForestEventAction.AttackWolf);
    });

    it('should return correct actions for campfire event', async () => {
      const { forestService } = await TestUtils.createForest();

      await forestService.createEvent(ForestEventType.Campfire);

      const actions = forestService.getStatus().currentEvent?.availableActions;
      expect(actions).toContain(ForestEventAction.Rest);
    });

    it('should return correct actions for chest event', async () => {
      const { forestService } = await TestUtils.createForest();

      await forestService.createEvent(ForestEventType.Chest);

      const actions = forestService.getStatus().currentEvent?.availableActions;
      expect(actions).toContain(ForestEventAction.PassBy);
      expect(actions).toContain(ForestEventAction.OpenChest);
    });
  });

  describe('loot and search speed modifier', () => {
    it('should return empty loot and modifier 1 initially', async () => {
      const { forestService } = await TestUtils.createForest();
      const status = forestService.getStatus();

      expect(status.loot).toEqual({ gold: 0, exp: 0, components: {}, junk: {} });
      expect(status.searchSpeedModifier).toBe(1);
    });

    it('should include collected loot and increase searchSpeedModifier by components only', async () => {
      const { forestService } = await TestUtils.createForest();

      forestService.player.stats.addGold(250);
      forestService.player.stats.addComponent(ItemComponent.Wood, 3);
      forestService.player.stats.addComponent(ItemComponent.Iron, 2);

      const status = forestService.getStatus();
      expect(status.loot.gold).toBe(250);
      expect(status.loot.components).toEqual({
        [ItemComponent.Wood]: 3,
        [ItemComponent.Iron]: 2,
      });
      // 5 components * 0.05 = 0.25 => 1.25 (gold does not affect modifier)
      expect(status.searchSpeedModifier).toBe(1.25);
    });

    it('should cap searchSpeedModifier at 1.5', async () => {
      const { forestService } = await TestUtils.createForest();

      forestService.player.stats.addComponent(ItemComponent.Wood, 15);

      expect(forestService.getSearchSpeedModifier()).toBe(1.5);
    });

    it('should drop junk on Edge when roll is within 35%', async () => {
      const { forestService } = await TestUtils.createForest();

      TestUtils.mockRandom(0.1);
      expect(forestService.shouldDropJunk()).toBe(true);

      TestUtils.mockRandom(0.9);
      expect(forestService.shouldDropJunk()).toBe(false);
    });
  });

  describe('high-level reward penalty and vigor', () => {
    it('should compute stepped reward multipliers for levels 1..12', () => {
      expect(getForestRewardMultiplier(1)).toBe(1);
      expect(getForestRewardMultiplier(4)).toBe(1);
      expect(getForestRewardMultiplier(5)).toBe(0.6);
      expect(getForestRewardMultiplier(6)).toBe(0.5);
      expect(getForestRewardMultiplier(7)).toBe(0.4);
      expect(getForestRewardMultiplier(8)).toBe(0.3);
      expect(getForestRewardMultiplier(9)).toBe(0.2);
      expect(getForestRewardMultiplier(12)).toBe(0.2);
    });

    it('should drop component for 5+ lvl when probability roll succeeds', async () => {
      const { forestService, character } = await TestUtils.createForest({ exp: expToLevel(5) });
      expect(character.lvl).toBe(5);

      // 0.5 -> rndm('1d100') = 51 <= 60 (drops), 51 > 0.3 (no spider), woodAmount = 1
      TestUtils.mockRandom(0.5);
      await forestService.createEvent(ForestEventType.FallenTree);

      const result = await forestService.handleEventAction(ForestEventAction.ChopTree);

      expect(result.reward?.components?.[ItemComponent.Wood]).toBe(1);
      expect(forestService.player.stats.collect.components[ItemComponent.Wood]).toBe(1);
    });

    it('should skip component drop and update message for 5+ lvl when probability roll fails', async () => {
      const { forestService } = await TestUtils.createForest({ exp: expToLevel(5) });

      // 0.9 -> rndm('1d100') = 91 > 60 (does not drop), 91 > 0.3 (no spider)
      TestUtils.mockRandom(0.9);
      await forestService.createEvent(ForestEventType.FallenTree);

      const result = await forestService.handleEventAction(ForestEventAction.ChopTree);

      expect(result.reward?.components?.[ItemComponent.Wood]).toBeUndefined();
      expect(forestService.player.stats.collect.components[ItemComponent.Wood]).toBeUndefined();
      expect(result.message).toContain('добыча в лесу снижена');
    });

    it('should scale chest gold and sync result message for 5+ lvl', async () => {
      const { forestService } = await TestUtils.createForest({ exp: expToLevel(5) });

      // 0.5 -> randInt(1, 5) = 3 => base gold 3 * 5 = 15 => scaled floor(15 * 0.6) = 9
      TestUtils.mockRandom(0.5);
      await forestService.createEvent(ForestEventType.Chest);

      const result = await forestService.handleEventAction(ForestEventAction.OpenChest);

      expect(result.reward?.gold).toBe(9);
      expect(forestService.player.stats.collect.gold).toBe(9);
      expect(result.message).toContain('9 золота');
    });

    it('should not award exp on exit with zero exp and zero vigor', async () => {
      const { forestService, character } = await TestUtils.createForest();
      mockTransaction();
      character.charObj.vigor = { energy: 0, lastResetDate: new Date() };
      const initialExp = character.resources.exp;

      await forestService.endForest('exit');

      expect(character.resources.exp).toBe(initialExp);
    });

    it('should defer battle saving and apply vigor and level multiplier in endForest', async () => {
      const { forestService, character } = await TestUtils.createForest({ exp: expToLevel(5) });
      mockTransaction();
      character.charObj.vigor = { energy: 100, lastResetDate: new Date() };
      const initialExp = character.resources.exp;
      const addResourcesSpy = spyOn(character.resources, 'addResources');

      const mockGame = {
        history: { roundsCount: 4 },
        players: {
          aliveNonBotPlayers: [{ id: character.id }],
          nonBotPlayers: [],
        },
      } as unknown as GameService;

      const rewardService = new ForestRewardService(mockGame);
      const levelUpMap = await rewardService.saveRewards();
      expect(levelUpMap.size).toBe(0);
      expect(addResourcesSpy).not.toHaveBeenCalled();

      await forestService.handleBattleEnd(mockGame, {});
      forestService.player.stats.collect.exp = 100;

      await forestService.endForest('exit');

      expect(addResourcesSpy).toHaveBeenCalledTimes(1);
      expect(character.resources.vigor.energy).toBe(96);
      // 100 * 2 (vigor > 75) * 0.6 (lvl 5) = 120
      expect(character.resources.exp).toBe(initialExp + 120);
    });

    it('should still deduct vigor and release character when forest.save rejects', async () => {
      const { forestService, character, forest } = await TestUtils.createForest();
      mockTransaction();
      character.charObj.vigor = { energy: 80, lastResetDate: new Date() };

      const mockGame = {
        history: { roundsCount: 4 },
        players: {
          aliveNonBotPlayers: [{ id: character.id }],
        },
      } as unknown as GameService;

      await forestService.handleBattleEnd(mockGame, {});
      spyOn(forest, 'save').mockRejectedValueOnce(new Error('DB write failed'));

      await forestService.endForest('exit');

      expect(character.forestID).toBe('');
      expect(arena.forests[forestService.id]).toBeUndefined();
      expect(character.resources.vigor.energy).toBe(76);
    });

    it('should deduct vigor and save resources only once on concurrent endForest calls', async () => {
      const { forestService, character, forest } = await TestUtils.createForest();
      mockTransaction();
      character.charObj.vigor = { energy: 80, lastResetDate: new Date() };

      const mockGame = {
        history: { roundsCount: 4 },
        players: {
          aliveNonBotPlayers: [{ id: character.id }],
        },
      } as unknown as GameService;

      await forestService.handleBattleEnd(mockGame, {});
      forestService.player.stats.collect.exp = 100;

      let resolveSave!: (value: typeof forest) => void;
      spyOn(forest, 'save').mockImplementationOnce(
        () =>
          new Promise<typeof forest>((resolve) => {
            resolveSave = resolve;
          }),
      );
      const addResourcesSpy = spyOn(character.resources, 'addResources');

      const firstEnd = forestService.endForest('exit');
      const secondEnd = forestService.endForest('exit');
      resolveSave(forest);
      await Promise.all([firstEnd, secondEnd]);

      expect(addResourcesSpy).toHaveBeenCalledTimes(1);
      expect(character.resources.vigor.energy).toBe(76);
    });
  });

  describe('static methods', () => {
    it('isPlayerInForest should return true for player in forest', async () => {
      const { char } = await TestUtils.createForest();

      expect(ForestService.isPlayerInForest(char.id)).toBe(true);
    });

    it('isPlayerInForest should return false for player not in forest', async () => {
      const char = await TestUtils.createCharacter();

      expect(ForestService.isPlayerInForest(char.id)).toBe(false);
    });
  });
});
