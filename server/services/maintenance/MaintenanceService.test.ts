import { afterEach, describe, expect, it, spyOn } from 'bun:test';
import {
  ForestEventAction,
  ForestEventType,
  ForestState,
  ItemComponent,
  TowerState,
} from '@fwo/shared';
import arena from '@/arena';
import { ForestEnemyPlayerHandler } from '@/arena/ForestService/events/otherPlayer';
import type GameService from '@/arena/GameService';
import GameServiceClass from '@/arena/GameService';
import type { TowerService } from '@/arena/TowerService/TowerService';
import * as gameHelper from '@/helpers/gameHelper';
import app from '@/server';
import {
  MaintenanceService,
  type MaintenanceSnapshot,
  maintenanceService,
} from '@/services/maintenance/MaintenanceService';
import TestUtils from '@/utils/testUtils';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function createMockGame(id: string, playerNicks: string[]): GameService {
  return {
    info: { id },
    players: {
      nonBotPlayers: playerNicks.map((nick) => ({ nick })),
      players: playerNicks.map((nick) => ({ nick })),
    },
  } as unknown as GameService;
}

function createMockTower(id: string, lvl: number, nicknames: string[], currentGame?: GameService) {
  return {
    id,
    lvl,
    state: currentGame ? TowerState.Battle : TowerState.Waiting,
    currentGame,
    characters: nicknames.map((nickname) => ({ nickname })),
  } as unknown as TowerService;
}

describe('MaintenanceService', () => {
  afterEach(() => {
    ForestEnemyPlayerHandler.clearAllSessions();
    maintenanceService.reset();
    arena.games = {};
    arena.towers = {};
  });

  it('transitions directly from running to ready when there are no active sessions', () => {
    let clearedCalled = 0;
    const service = new MaintenanceService({
      settleDelayMs: 20,
      clearAllQueues: () => {
        clearedCalled += 1;
        return 2;
      },
    });

    const result = service.startDrain(12345);

    expect(clearedCalled).toBe(1);
    expect(result.alreadyActive).toBe(false);
    expect(result.state).toBe('ready');
    expect(result.clearedQueuedPlayers).toBe(2);
    expect(result.snapshot.isEmpty).toBe(true);
    expect(service.isMaintenanceActive()).toBe(true);
    expect(service.getState()).toBe('ready');
  });

  it('deduplicates nested forest and tower games in snapshot while counting raw games', async () => {
    const { forestService, character } = await TestUtils.createForest();
    const forestGame = createMockGame('forest-game-1', [character.nickname]);
    forestService.currentGame = forestGame;
    forestService.forest.state = ForestState.Battle;
    arena.games['forest-game-1'] = forestGame;

    const towerGame = createMockGame('tower-game-1', ['TowerHero']);
    const tower = createMockTower('tower-1', 3, ['TowerHero'], towerGame);
    arena.towers['tower-1'] = tower;
    arena.games['tower-game-1'] = towerGame;

    const arenaGame = createMockGame('arena-game-1', ['DuelistA', 'DuelistB']);
    arena.games['arena-game-1'] = arenaGame;

    const service = new MaintenanceService({ settleDelayMs: 20 });
    const snapshot = service.getSnapshot();

    expect(snapshot.standaloneGames).toEqual([
      { id: 'arena-game-1', players: ['DuelistA', 'DuelistB'] },
    ]);
    expect(snapshot.forests).toEqual([
      {
        id: forestService.id,
        playerName: character.nickname,
        inBattle: true,
        evacuateAfterBattle: false,
      },
    ]);
    expect(snapshot.towers).toEqual([
      {
        id: 'tower-1',
        lvl: 3,
        players: ['TowerHero'],
        inBattle: true,
      },
    ]);
    expect(snapshot.rawCounts).toEqual({
      games: 3,
      forests: 1,
      towers: 1,
      pendingWork: 0,
    });
    expect(snapshot.isEmpty).toBe(false);
  });

  it('waits for active sessions and settle timer before transitioning draining -> ready', async () => {
    arena.games['game-1'] = createMockGame('game-1', ['Hero']);

    const service = new MaintenanceService({ settleDelayMs: 40 });
    const readyEvents: Array<{ snapshot: MaintenanceSnapshot; notifyChatIds: number[] }> = [];
    service.on('ready', (payload) => readyEvents.push(payload));

    const startRes = service.startDrain(111);
    expect(startRes.state).toBe('draining');

    // Duplicate startDrain is idempotent and adds second admin chat to subscribers
    const secondStart = service.startDrain(222);
    expect(secondStart.alreadyActive).toBe(true);
    expect(secondStart.state).toBe('draining');

    // Session finishes
    delete arena.games['game-1'];
    service.notifyActivityChanged();

    // Still draining during settle delay
    expect(service.getState()).toBe('draining');
    expect(readyEvents).toHaveLength(0);

    await sleep(60);

    expect(service.getState()).toBe('ready');
    expect(readyEvents).toHaveLength(1);
    expect(readyEvents[0].notifyChatIds).toEqual([111, 222]);
    expect(service.getNotifyChatIds()).toEqual([]);
  });

  it('keeps server draining while trackPendingWork is active and recovers on error', async () => {
    const service = new MaintenanceService({ settleDelayMs: 30 });
    const readyEvents: number[][] = [];
    service.on('ready', ({ notifyChatIds }) => readyEvents.push(notifyChatIds));

    let resolveWork!: () => void;
    const workPromise = service.trackPendingWork(
      () =>
        new Promise<void>((resolve) => {
          resolveWork = resolve;
        }),
    );

    const startRes = service.startDrain(777);
    expect(startRes.state).toBe('draining');
    expect(startRes.snapshot.rawCounts.pendingWork).toBe(1);

    await sleep(50);
    expect(service.getState()).toBe('draining');
    expect(readyEvents).toHaveLength(0);

    resolveWork();
    await workPromise;

    await sleep(50);
    expect(service.getState()).toBe('ready');
    expect(readyEvents).toEqual([[777]]);

    // Error inside trackPendingWork still decrements pendingWork in finally
    service.cancelDrain();
    let rejectWork!: (err: Error) => void;
    const failingWork = service.trackPendingWork(
      () =>
        new Promise<void>((_, reject) => {
          rejectWork = reject;
        }),
    );
    expect(service.startDrain(888).state).toBe('draining');
    rejectWork(new Error('DB failure'));
    await expect(failingWork).rejects.toThrow('DB failure');

    await sleep(50);
    expect(service.getState()).toBe('ready');
  });

  it('cancels pending settle timer when new pending work starts or drain is cancelled', async () => {
    arena.games.g1 = createMockGame('g1', ['Hero']);
    const service = new MaintenanceService({ settleDelayMs: 50 });
    let readyCount = 0;
    service.on('ready', () => {
      readyCount += 1;
    });

    service.startDrain(100);
    delete arena.games.g1;
    service.notifyActivityChanged();

    // Cancel before settle timer fires
    await sleep(20);
    service.cancelDrain();
    await sleep(50);

    expect(service.getState()).toBe('running');
    expect(readyCount).toBe(0);
  });

  it('evacuates waiting/event forests with loot and defers battle forests until battle end', async () => {
    const waiting = await TestUtils.createForest();
    const waitingInitialGold = waiting.character.resources.gold;
    waiting.forestService.player.stats.addGold(120);
    waiting.forestService.player.stats.addComponent(ItemComponent.Wood, 2);

    const eventForest = await TestUtils.createForest();
    const eventInitialGold = eventForest.character.resources.gold;
    await eventForest.forestService.createEvent(ForestEventType.Chest);
    eventForest.forestService.player.stats.addGold(80);

    const battleForest = await TestUtils.createForest();
    const battleInitialGold = battleForest.character.resources.gold;
    battleForest.forestService.forest.state = ForestState.Battle;
    battleForest.forestService.player.stats.addGold(50);

    const clearSessionsSpy = spyOn(ForestEnemyPlayerHandler, 'clearAllSessions');
    const service = new MaintenanceService({
      settleDelayMs: 20,
      clearForestPvpSessions: () => ForestEnemyPlayerHandler.clearAllSessions(),
    });

    service.startDrain(555);
    const result = await service.evacuateForests();

    expect(clearSessionsSpy).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      evacuatedNow: 2,
      deferredAfterBattle: 1,
      failed: 0,
    });

    // Waiting and Event forests ended safely with loot and NO death penalty
    expect(arena.forests[waiting.forestService.id]).toBeUndefined();
    expect(waiting.character.forestID).toBe('');
    expect(waiting.character.resources.gold).toBe(waitingInitialGold + 120);
    expect(waiting.character.getPenaltyDate('forest_death')).toBe(false);

    expect(arena.forests[eventForest.forestService.id]).toBeUndefined();
    expect(eventForest.character.forestID).toBe('');
    expect(eventForest.character.resources.gold).toBe(eventInitialGold + 80);

    // Battle forest stays active and marked for deferred evacuation
    expect(arena.forests[battleForest.forestService.id]).toBe(battleForest.forestService);
    expect(battleForest.forestService.evacuateAfterBattle).toBe(true);

    // Winning the battle triggers automatic safe exit with loot
    const mockBattle = {
      history: { roundsCount: 2 },
      players: {
        aliveNonBotPlayers: [{ id: battleForest.character.id }],
      },
    } as unknown as GameService;
    await battleForest.forestService.handleBattleEnd(mockBattle, { gold: 30 });

    expect(arena.forests[battleForest.forestService.id]).toBeUndefined();
    expect(battleForest.character.forestID).toBe('');
    expect(battleForest.character.resources.gold).toBe(battleInitialGold + 80);
    expect(battleForest.character.getPenaltyDate('forest_death')).toBe(false);
  });

  it('handles death in deferred-evacuation forest battle normally and clears flag on cancelDrain', async () => {
    const battleForestA = await TestUtils.createForest();
    battleForestA.forestService.forest.state = ForestState.Battle;

    const battleForestB = await TestUtils.createForest();
    battleForestB.forestService.forest.state = ForestState.Battle;

    const service = new MaintenanceService({ settleDelayMs: 20 });
    service.startDrain(123);
    await service.evacuateForests();

    expect(battleForestA.forestService.evacuateAfterBattle).toBe(true);
    expect(battleForestB.forestService.evacuateAfterBattle).toBe(true);

    // Losing the battle still applies death penalty
    const lostBattle = {
      history: { roundsCount: 3 },
      players: { aliveNonBotPlayers: [] },
    } as unknown as GameService;
    await battleForestA.forestService.handleBattleEnd(lostBattle, {});
    expect(battleForestA.character.getPenaltyDate('forest_death')).toBeDate();

    // Cancelling drain resets evacuateAfterBattle on remaining forests
    service.cancelDrain();
    expect(battleForestB.forestService.evacuateAfterBattle).toBe(false);
  });

  it('holds pendingWork while ForestService.endForest persists the character update', async () => {
    const { forestService, character } = await TestUtils.createForest();
    const persistSpy = TestUtils.mockPersistence(character);
    const basePersist = persistSpy.getMockImplementation();
    let resolvePersist!: () => void;
    let markPersistStarted!: () => void;
    const persistStarted = new Promise<void>((resolve) => {
      markPersistStarted = resolve;
    });

    persistSpy.mockImplementationOnce(async (query: any, options?: any) => {
      markPersistStarted();
      await new Promise<void>((resolve) => {
        resolvePersist = resolve;
      });
      return (await basePersist?.(query, options)) ?? null;
    });

    maintenanceService.startDrain(321);
    const endPromise = forestService.endForest('exit');
    await persistStarted;

    // At this point arena.forests[id] is deleted, but endForest is still awaiting persistUpdate
    expect(arena.forests[forestService.id]).toBeUndefined();
    expect(maintenanceService.getSnapshot().rawCounts.pendingWork).toBeGreaterThan(0);
    expect(maintenanceService.getSnapshot().isEmpty).toBe(false);

    await sleep(30);
    expect(maintenanceService.getState()).toBe('draining');

    resolvePersist();
    await endPromise;

    expect(maintenanceService.getSnapshot().isEmpty).toBe(true);
  });

  it('skips new ForestEnemyPlayerHandler PvP matches while maintenance is active', async () => {
    const forestA = await TestUtils.createForest();
    const forestB = await TestUtils.createForest();
    const startEventsSpy = spyOn(ForestEnemyPlayerHandler, 'startEvents');

    maintenanceService.startDrain();
    ForestEnemyPlayerHandler.matchPlayers();

    expect(startEventsSpy).not.toHaveBeenCalled();
    expect(forestA.forestService.forest.state).toBe(ForestState.Waiting);
    expect(forestB.forestService.forest.state).toBe(ForestState.Waiting);
  });

  it('deletes game from arena.games and emits static end event on GameService.end', async () => {
    const char = await TestUtils.createCharacter();
    const charService = arena.characters[char.id];
    const game = new GameServiceClass([char.id]);
    game.info = { id: 'test-game-cleanup', players: [char.id] } as GameService['info'];
    arena.games['test-game-cleanup'] = game;
    charService.gameId = 'test-game-cleanup';

    const order: string[] = [];
    game.on('end', () => {
      order.push('instance:end');
      // Instance 'end' runs before arena.games deletion so handlers can trackPendingWork first
      expect(arena.games['test-game-cleanup']).toBe(game);
    });

    const onStaticEnd = (endedGame: GameService) => {
      if (endedGame.info.id === 'test-game-cleanup') {
        order.push('static:end');
        expect(arena.games['test-game-cleanup']).toBeUndefined();
      }
    };
    GameServiceClass.emitter.on('end', onStaticEnd);

    try {
      game.end([]);
      await sleep(1100);

      expect(arena.games['test-game-cleanup']).toBeUndefined();
      expect(charService.gameId).toBe('');
      expect(order).toEqual(['instance:end', 'static:end']);
    } finally {
      GameServiceClass.emitter.off('end', onStaticEnd);
    }
  });

  it('waits for in-flight wolf battle creation during evacuation instead of closing forest first', async () => {
    const { forestService, character } = await TestUtils.createForest();
    await forestService.createEvent(ForestEventType.Wolf);

    let resolveCreateGame!: (game: GameService) => void;
    const fakeGame = {
      info: { id: 'wolf-race-game' },
      players: { nonBotPlayers: [{ nick: character.nickname }], players: [] },
      on: () => {},
    } as unknown as GameService;

    const createGameSpy = spyOn(gameHelper, 'createForestGame').mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveCreateGame = resolve;
        }),
    );

    try {
      maintenanceService.startDrain(42);

      // Player attacks wolf -> createForestGame is awaiting MongoDB while state is still Event
      const actionPromise = forestService.handleEventAction(ForestEventAction.AttackWolf);
      expect(forestService.isEventInProgress).toBe(true);
      expect(forestService.forest.state).toBe(ForestState.Event);

      // Admin triggers evacuation while createForestGame is still pending
      const evacuatePromise = maintenanceService.evacuateForests();
      await sleep(10);

      // Forest must NOT be closed while battle creation is in flight
      expect(forestService.forest.state).toBe(ForestState.Event);
      expect(arena.forests[forestService.id]).toBe(forestService);

      // MongoDB responds and battle starts
      arena.games['wolf-race-game'] = fakeGame;
      resolveCreateGame(fakeGame);

      await actionPromise;
      const evacResult = await evacuatePromise;

      expect(evacResult).toEqual({
        evacuatedNow: 0,
        deferredAfterBattle: 1,
        failed: 0,
      });
      expect(forestService.forest.state).toBe(ForestState.Battle);
      expect(forestService.evacuateAfterBattle).toBe(true);
      expect(arena.forests[forestService.id]).toBe(forestService);
      expect(maintenanceService.getState()).toBe('draining');
    } finally {
      createGameSpy.mockRestore();
    }
  });

  it('waitForPendingWork resolves immediately when idle, waits for active work, and honors timeout', async () => {
    const service = new MaintenanceService({ settleDelayMs: 20 });

    // Idle -> resolves immediately
    expect(await service.waitForPendingWork(50)).toBe(true);

    // Active work that completes within timeout
    let finishWork!: () => void;
    const work = service.trackPendingWork(
      () =>
        new Promise<void>((resolve) => {
          finishWork = resolve;
        }),
    );

    const waitPromise = service.waitForPendingWork(200);
    await sleep(15);
    finishWork();
    await work;
    expect(await waitPromise).toBe(true);

    // Active work that exceeds timeout
    let finishSlowWork!: () => void;
    const slowWork = service.trackPendingWork(
      () =>
        new Promise<void>((resolve) => {
          finishSlowWork = resolve;
        }),
    );

    expect(await service.waitForPendingWork(30)).toBe(false);
    finishSlowWork();
    await slowWork;
  });

  it('exposes maintenance state and active counts on GET /health', async () => {
    const runningRes = await app.request('/health');
    expect(runningRes.status).toBe(200);
    expect(await runningRes.json()).toEqual({
      ok: true,
      state: 'running',
      active: { games: 0, forests: 0, towers: 0 },
    });

    arena.games['health-game'] = createMockGame('health-game', ['Tester']);
    maintenanceService.startDrain();

    const drainingRes = await app.request('/health');
    expect(drainingRes.status).toBe(200);
    expect(await drainingRes.json()).toEqual({
      ok: true,
      state: 'draining',
      active: { games: 1, forests: 0, towers: 0 },
    });
  });
});
