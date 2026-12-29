import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test';
import EventEmitter from 'node:events';
import {
  ForestEventAction,
  type ForestEventResult,
  ForestEventType,
  ForestState,
  ItemComponent,
} from '@fwo/shared';
import mongoose from 'mongoose';
import type { ClientSession } from 'mongoose';
import type GameService from '@/arena/GameService';
import * as gameHelper from '@/helpers/gameHelper';
import TestUtils from '@/utils/testUtils';
import { ForestEnemyPlayerHandler } from './otherPlayer';

const testSession = {} as ClientSession;

describe('ForestEnemyPlayerHandler / OtherPlayer event', () => {
  beforeEach(() => {
    TestUtils.cleanupForests();
    ForestEnemyPlayerHandler.sessions.clear();
    ForestEnemyPlayerHandler.forestToSession.clear();
    spyOn(mongoose.connection, 'transaction').mockImplementation(async (fn: any) =>
      fn(testSession),
    );
  });

  afterEach(() => {
    for (const session of [...ForestEnemyPlayerHandler.sessions.values()]) {
      ForestEnemyPlayerHandler.cleanupSession(session);
    }
    TestUtils.cleanupForests();
    TestUtils.restoreRandom();
    mock.restore();
  });

  it('resolves encounter via timeout when one player acts and the other is AFK, without hanging either forest', async () => {
    const { forestService: forestA } = await TestUtils.createForest();
    const { forestService: forestB } = await TestUtils.createForest();

    const resolvedA: ForestEventResult[] = [];
    const resolvedB: ForestEventResult[] = [];
    forestA.on('eventResolved', (_f, result) => resolvedA.push(result));
    forestB.on('eventResolved', (_f, result) => resolvedB.push(result));

    ForestEnemyPlayerHandler.startEvents([forestA, forestB]);

    expect(forestA.forest.state).toBe(ForestState.Event);
    expect(forestB.forest.state).toBe(ForestState.Event);
    expect(forestA.isPaused).toBe(true);
    expect(forestB.isPaused).toBe(true);

    // Игрок A нажимает "Атаковать", игрок B молчит
    const firstResult = await forestA.handleEventAction(ForestEventAction.Attack);
    expect(firstResult.resolved).toBe(false);
    expect(forestA.forest.state).toBe(ForestState.Waiting);
    expect(forestA.isPaused).toBe(true);

    // Пока ждём игрока B, тики игрока A не должны запускать случайные события
    const createEventSpy = spyOn(forestA, 'createEvent');
    forestA.tick();
    expect(createEventSpy).not.toHaveBeenCalled();

    // Истекает таймер события у игрока B -> tickEvent должен отработать таймаут
    if (!forestB.currentEvent) {
      throw new Error('Expected forestB to have an active event');
    }
    forestB.currentEvent.expiresAt = new Date(Date.now() - 1000);
    await forestB.tickEvent();

    // Сессия завершена и очищена
    expect(ForestEnemyPlayerHandler.sessions.size).toBe(0);
    expect(ForestEnemyPlayerHandler.forestToSession.size).toBe(0);

    // Оба игрока получили финальный resolved=true результат
    expect(resolvedA).toHaveLength(2);
    expect(resolvedA[0].resolved).toBe(false);
    expect(resolvedA[1].resolved).toBe(true);
    expect(resolvedA[1].message).toContain('не получилось его догнать');

    expect(resolvedB).toHaveLength(1);
    expect(resolvedB[0].resolved).toBe(true);
    expect(resolvedB[0].message).toContain('скрыться в чаще леса');

    // Оба леса разморожены и готовы к следующим событиям
    expect(forestA.isPaused).toBe(false);
    expect(forestB.isPaused).toBe(false);
    expect(forestA.forest.state).toBe(ForestState.Waiting);
    expect(forestB.forest.state).toBe(ForestState.Waiting);

    // В историю событий записаны валидные завершённые объекты с type и expiresAt
    expect(forestA.forest.events[0].type).toBe(ForestEventType.OtherPlayer);
    expect(forestA.forest.events[0].expiresAt).toBeInstanceOf(Date);
    expect(forestA.forest.events[0].resolved).toBe(true);
    expect(forestA.forest.events[0].result).toContain('не получилось его догнать');
    expect(forestB.forest.events[0].type).toBe(ForestEventType.OtherPlayer);
    expect(forestB.forest.events[0].expiresAt).toBeInstanceOf(Date);
    expect(forestB.forest.events[0].resolved).toBe(true);
  });

  it('resolves encounter cleanly when both players time out', async () => {
    const { forestService: forestA } = await TestUtils.createForest();
    const { forestService: forestB } = await TestUtils.createForest();

    const resolvedA: ForestEventResult[] = [];
    const resolvedB: ForestEventResult[] = [];
    forestA.on('eventResolved', (_f, result) => resolvedA.push(result));
    forestB.on('eventResolved', (_f, result) => resolvedB.push(result));

    ForestEnemyPlayerHandler.startEvents([forestA, forestB]);

    if (!forestA.currentEvent || !forestB.currentEvent) {
      throw new Error('Expected both forests to have active events');
    }
    forestA.currentEvent.expiresAt = new Date(Date.now() - 1000);
    forestB.currentEvent.expiresAt = new Date(Date.now() - 1000);

    await forestA.tickEvent();
    expect(forestA.isPaused).toBe(true);

    await forestB.tickEvent();

    expect(ForestEnemyPlayerHandler.sessions.size).toBe(0);
    expect(forestA.isPaused).toBe(false);
    expect(forestB.isPaused).toBe(false);
    expect(resolvedA.at(-1)?.resolved).toBe(true);
    expect(resolvedB.at(-1)?.resolved).toBe(true);
  });

  it('notifies both players and resumes ticking when PassBy + Attack happens', async () => {
    const { forestService: forestA } = await TestUtils.createForest();
    const { forestService: forestB } = await TestUtils.createForest();

    const resolvedA: ForestEventResult[] = [];
    forestA.on('eventResolved', (_f, result) => resolvedA.push(result));

    ForestEnemyPlayerHandler.startEvents([forestA, forestB]);

    const resA = await forestA.handleEventAction(ForestEventAction.PassBy);
    expect(resA.resolved).toBe(false);

    const resB = await forestB.handleEventAction(ForestEventAction.Attack);
    expect(resB.resolved).toBe(true);
    expect(resB.success).toBe(false);

    expect(resolvedA).toHaveLength(2);
    expect(resolvedA[1].resolved).toBe(true);
    expect(resolvedA[1].success).toBe(true);
    expect(forestA.isPaused).toBe(false);
    expect(forestB.isPaused).toBe(false);

    // Игрок может выйти из леса после завершения встречи
    await forestA.exitForest();
    await forestA.createEvent(ForestEventType.Campfire);
    await forestA.handleEventAction(ForestEventAction.PassBy);
    // Доводим таймер до нуля через тики
    for (let i = 0; i < 30 && forestA.forest.state === ForestState.Waiting; i++) {
      await forestA.tickWaiting();
    }
    expect(forestA.forest.state).toBe(ForestState.Finished);
  });

  it('starts PvP battle when both attack, notifies partner, and resumes winner forest after battle', async () => {
    const { forestService: forestA, character: charA } = await TestUtils.createForest();
    const { forestService: forestB } = await TestUtils.createForest();

    forestA.player.stats.addGold(50);
    forestB.player.stats.addGold(75);
    forestB.player.stats.addComponent(ItemComponent.Wood, 2);

    const fakeGame = Object.assign(new EventEmitter(), {
      info: { id: 'pvp-game-1' },
      history: { roundsCount: 3 },
      players: {
        aliveNonBotPlayers: [{ id: charA.id }],
      },
    }) as unknown as GameService;

    const createGameSpy = spyOn(gameHelper, 'createForestGame').mockResolvedValueOnce(fakeGame);

    const resolvedA: ForestEventResult[] = [];
    forestA.on('eventResolved', (_f, result) => resolvedA.push(result));

    ForestEnemyPlayerHandler.startEvents([forestA, forestB]);

    await forestA.handleEventAction(ForestEventAction.Attack);
    const resB = await forestB.handleEventAction(ForestEventAction.Attack);

    expect(createGameSpy).toHaveBeenCalledTimes(1);
    expect(resB.resolved).toBe(true);
    expect(resolvedA.at(-1)?.resolved).toBe(true);
    expect(resolvedA.at(-1)?.message).toContain('готов принять бой');
    expect(forestA.forest.state).toBe(ForestState.Battle);
    expect(forestB.forest.state).toBe(ForestState.Battle);
    expect(forestA.isPaused).toBe(false);
    expect(forestB.isPaused).toBe(false);
    expect(ForestEnemyPlayerHandler.sessions.size).toBe(0);

    // Завершаем бой: A победил, B погиб
    await Promise.all([
      forestA.handleBattleEnd(fakeGame, { gold: 75 }),
      forestB.handleBattleEnd(fakeGame, { gold: 50 }),
    ]);

    expect(forestB.forest.state).toBe(ForestState.Finished);
    expect(forestA.forest.state).toBe(ForestState.Waiting);
    expect(forestA.isPaused).toBe(false);
    expect(forestA.forest.battlesWon).toBe(1);

    createGameSpy.mockRestore();
  });

  it('recovers both forests when createForestGame throws or returns undefined', async () => {
    const { forestService: forestA } = await TestUtils.createForest();
    const { forestService: forestB } = await TestUtils.createForest();

    const createGameSpy = spyOn(gameHelper, 'createForestGame').mockRejectedValueOnce(
      new Error('Telegram topic creation failed'),
    );

    const resolvedA: ForestEventResult[] = [];
    forestA.on('eventResolved', (_f, result) => resolvedA.push(result));

    ForestEnemyPlayerHandler.startEvents([forestA, forestB]);

    await forestA.handleEventAction(ForestEventAction.Attack);
    const resB = await forestB.handleEventAction(ForestEventAction.Attack);

    expect(resB.resolved).toBe(true);
    expect(resB.success).toBe(false);
    expect(resB.message).toContain('Бой не состоялся');

    expect(resolvedA.at(-1)?.resolved).toBe(true);
    expect(resolvedA.at(-1)?.message).toContain('Бой не состоялся');
    expect(forestA.isPaused).toBe(false);
    expect(forestB.isPaused).toBe(false);
    expect(forestA.forest.state).toBe(ForestState.Waiting);
    expect(forestB.forest.state).toBe(ForestState.Waiting);
    expect(ForestEnemyPlayerHandler.sessions.size).toBe(0);
    expect(ForestEnemyPlayerHandler.forestToSession.size).toBe(0);

    createGameSpy.mockRestore();
  });

  it('cancels session, records encounter in partner history, and allows escaping partner to exit', async () => {
    const { forestService: forestA } = await TestUtils.createForest();
    const { forestService: forestB } = await TestUtils.createForest();

    const resolvedB: ForestEventResult[] = [];
    forestB.on('eventResolved', (_f, result) => resolvedB.push(result));

    await forestB.exitForest();
    ForestEnemyPlayerHandler.startEvents([forestA, forestB]);

    await forestA.endForest('exit');

    expect(ForestEnemyPlayerHandler.sessions.size).toBe(0);
    expect(ForestEnemyPlayerHandler.forestToSession.size).toBe(0);
    expect(forestB.forest.state).toBe(ForestState.Waiting);
    expect(forestB.isPaused).toBe(false);
    expect(forestB.currentEvent).toBeUndefined();
    expect(resolvedB).toHaveLength(1);
    expect(resolvedB[0].resolved).toBe(true);
    expect(resolvedB[0].message).toContain('скрылся в чаще леса');

    // Событие сохранено в истории партнёра с escaping: true и resolved: true
    expect(forestB.getEventsCount()).toBe(1);
    expect(forestB.forest.events[0].type).toBe(ForestEventType.OtherPlayer);
    expect(forestB.forest.events[0].expiresAt).toBeInstanceOf(Date);
    expect(forestB.forest.events[0].resolved).toBe(true);
    expect(forestB.forest.events[0].escaping).toBe(true);

    // Партнёр, нажавший «Выйти из леса», выходит без лишнего случайного события
    const createEventSpy = spyOn(forestB, 'createEvent');
    for (let i = 0; i < 30 && forestB.forest.state === ForestState.Waiting; i++) {
      await forestB.tickWaiting();
    }
    expect(createEventSpy).not.toHaveBeenCalled();
    expect(forestB.forest.state).toBe(ForestState.Finished);
  });

  it('prevents timeout from racing with an in-flight handleEventAction', async () => {
    const { forestService: forestA } = await TestUtils.createForest();
    const { forestService: forestB } = await TestUtils.createForest();

    let resolveGame!: (value: GameService | undefined) => void;
    const createGameSpy = spyOn(gameHelper, 'createForestGame').mockImplementationOnce(
      () =>
        new Promise<GameService | undefined>((resolve) => {
          resolveGame = resolve;
        }),
    );

    ForestEnemyPlayerHandler.startEvents([forestA, forestB]);
    await forestA.handleEventAction(ForestEventAction.Attack);

    const attackPromise = forestB.handleEventAction(ForestEventAction.Attack);

    // Имитируем истечение таймера и двойной клик пока createForestGame ещё не завершился
    if (!forestB.currentEvent) {
      throw new Error('Expected forestB to have an active event');
    }
    forestB.currentEvent.expiresAt = new Date(Date.now() - 1000);
    await forestB.tickEvent();
    await expect(forestB.handleEventAction(ForestEventAction.PassBy)).rejects.toThrow(
      'Действие уже обрабатывается',
    );

    resolveGame(undefined);
    const resB = await attackPromise;
    expect(resB.message).toContain('Бой не состоялся');
    expect(forestB.forest.state).toBe(ForestState.Waiting);

    createGameSpy.mockRestore();
  });
});
