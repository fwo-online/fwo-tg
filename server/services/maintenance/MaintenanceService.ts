import EventEmitter from 'node:events';
import { ForestState, TowerState } from '@fwo/shared';
import arena from '@/arena';
import type { ForestService } from '@/arena/ForestService/ForestService';
import type GameService from '@/arena/GameService';
import type { TowerService } from '@/arena/TowerService/TowerService';

export type MaintenanceState = 'running' | 'draining' | 'ready';

export interface MaintenanceSnapshot {
  state: MaintenanceState;
  startedAt: Date | null;
  readyAt: Date | null;
  standaloneGames: Array<{ id: string; players: string[] }>;
  forests: Array<{
    id: string;
    playerName: string;
    inBattle: boolean;
    evacuateAfterBattle: boolean;
  }>;
  towers: Array<{
    id: string;
    lvl: number;
    players: string[];
    inBattle: boolean;
  }>;
  queuedPlayers: number;
  rawCounts: {
    games: number;
    forests: number;
    towers: number;
    pendingWork: number;
  };
  isEmpty: boolean;
}

export interface StartDrainResult {
  alreadyActive: boolean;
  state: MaintenanceState;
  clearedQueuedPlayers: number;
  snapshot: MaintenanceSnapshot;
}

export interface ForestEvacuationResult {
  evacuatedNow: number;
  deferredAfterBattle: number;
  failed: number;
  inFlight?: boolean;
}

export interface MaintenanceServiceOptions {
  settleDelayMs?: number;
  now?: () => Date;
  clearAllQueues?: () => number;
  clearForestPvpSessions?: () => void;
  logger?: Pick<Console, 'error' | 'warn' | 'info'>;
}

export const DEFAULT_SETTLE_DELAY_MS = 1500;

export class MaintenanceService extends EventEmitter<{
  ready: [payload: { snapshot: MaintenanceSnapshot; notifyChatIds: number[] }];
}> {
  private state: MaintenanceState = 'running';
  private startedAt: Date | null = null;
  private readyAt: Date | null = null;
  private pendingWork = 0;
  private pendingWorkWaiters: Array<() => void> = [];
  private settleTimer?: ReturnType<typeof setTimeout>;
  private notifyChatIds = new Set<number>();
  private evacuationInFlight = false;

  private readonly settleDelayMs: number;
  private readonly now: () => Date;
  private readonly clearAllQueuesFn: () => number;
  private clearForestPvpSessionsFn: () => void;
  private readonly logger: Pick<Console, 'error' | 'warn' | 'info'>;

  constructor(options: MaintenanceServiceOptions = {}) {
    super();
    this.settleDelayMs = options.settleDelayMs ?? DEFAULT_SETTLE_DELAY_MS;
    this.now = options.now ?? (() => new Date());
    this.clearAllQueuesFn = options.clearAllQueues ?? (() => arena.mm?.clearAllQueues?.() ?? 0);
    this.clearForestPvpSessionsFn = options.clearForestPvpSessions ?? (() => {});
    this.logger = options.logger ?? console;
  }

  setForestPvpSessionCleaner(fn: () => void): void {
    this.clearForestPvpSessionsFn = fn;
  }

  getState(): MaintenanceState {
    return this.state;
  }

  isMaintenanceActive(): boolean {
    return this.state !== 'running';
  }

  isEvacuatingForests(): boolean {
    return this.evacuationInFlight;
  }

  getNotifyChatIds(): number[] {
    return Array.from(this.notifyChatIds);
  }

  subscribeReadyNotification(chatId: number): void {
    if (this.state === 'draining') {
      this.notifyChatIds.add(chatId);
    }
  }

  getSnapshot(): MaintenanceSnapshot {
    const activeGames = Object.values(arena.games ?? {}).filter((game): game is GameService =>
      Boolean(game),
    );
    const activeForests = Object.values(arena.forests ?? {}).filter(
      (forest): forest is ForestService => Boolean(forest),
    );
    const activeTowers = Object.values(arena.towers ?? {}).filter((tower): tower is TowerService =>
      Boolean(tower),
    );

    const forestGameIds = new Set<string>();
    const forests = activeForests.map((forest) => {
      if (forest.currentGame?.info?.id) {
        forestGameIds.add(forest.currentGame.info.id);
      }
      return {
        id: forest.id,
        playerName: forest.character?.nickname ?? forest.player?.nick ?? forest.id,
        inBattle: forest.forest.state === ForestState.Battle,
        evacuateAfterBattle: Boolean(forest.evacuateAfterBattle),
      };
    });

    const towerGameIds = new Set<string>();
    const towers = activeTowers.map((tower) => {
      if (tower.currentGame?.info?.id) {
        towerGameIds.add(tower.currentGame.info.id);
      }
      return {
        id: tower.id,
        lvl: tower.lvl,
        players: tower.characters.filter(Boolean).map((character) => character.nickname),
        inBattle: tower.state === TowerState.Battle || Boolean(tower.currentGame),
      };
    });

    const standaloneGames = activeGames
      .filter((game) => {
        const gameId = game.info?.id;
        return !gameId || (!forestGameIds.has(gameId) && !towerGameIds.has(gameId));
      })
      .map((game) => {
        const humanPlayers = game.players?.nonBotPlayers?.map((player) => player.nick) ?? [];
        const fallbackPlayers = game.players?.players?.map((player) => player.nick) ?? [];
        return {
          id: game.info?.id ?? 'unknown',
          players: humanPlayers.length > 0 ? humanPlayers : fallbackPlayers,
        };
      });

    const queuedPlayers = Object.values(arena.mm?.allQueue ?? {}).reduce(
      (sum, queue) => sum + (queue?.items?.length ?? 0),
      0,
    );

    const rawCounts = {
      games: activeGames.length,
      forests: activeForests.length,
      towers: activeTowers.length,
      pendingWork: this.pendingWork,
    };

    const isEmpty =
      rawCounts.games === 0 &&
      rawCounts.forests === 0 &&
      rawCounts.towers === 0 &&
      rawCounts.pendingWork === 0;

    return {
      state: this.state,
      startedAt: this.startedAt,
      readyAt: this.readyAt,
      standaloneGames,
      forests,
      towers,
      queuedPlayers,
      rawCounts,
      isEmpty,
    };
  }

  startDrain(notifyChatId?: number): StartDrainResult {
    if (this.state !== 'running') {
      if (this.state === 'draining' && notifyChatId !== undefined) {
        this.notifyChatIds.add(notifyChatId);
      }

      return {
        alreadyActive: true,
        state: this.state,
        clearedQueuedPlayers: 0,
        snapshot: this.getSnapshot(),
      };
    }

    this.state = 'draining';
    this.startedAt = this.now();
    this.readyAt = null;
    this.clearSettleTimer();

    const clearedQueuedPlayers = this.clearAllQueuesFn();
    const snapshot = this.getSnapshot();

    if (snapshot.isEmpty) {
      this.state = 'ready';
      this.readyAt = this.now();
      return {
        alreadyActive: false,
        state: 'ready',
        clearedQueuedPlayers,
        snapshot: this.getSnapshot(),
      };
    }

    if (notifyChatId !== undefined) {
      this.notifyChatIds.add(notifyChatId);
    }

    return {
      alreadyActive: false,
      state: 'draining',
      clearedQueuedPlayers,
      snapshot,
    };
  }

  cancelDrain(): MaintenanceSnapshot {
    this.clearSettleTimer();
    this.notifyChatIds.clear();

    for (const forest of Object.values(arena.forests ?? {})) {
      if (forest) {
        forest.evacuateAfterBattle = false;
      }
    }

    this.state = 'running';
    this.startedAt = null;
    this.readyAt = null;

    return this.getSnapshot();
  }

  async trackPendingWork<T>(fn: () => Promise<T>): Promise<T> {
    this.pendingWork += 1;
    this.clearSettleTimer();

    try {
      return await fn();
    } finally {
      this.pendingWork = Math.max(0, this.pendingWork - 1);
      if (this.pendingWork === 0) {
        this.resolvePendingWorkWaiters();
      }
      this.notifyActivityChanged();
    }
  }

  waitForPendingWork(timeoutMs = 5_000): Promise<boolean> {
    if (this.pendingWork === 0) {
      return Promise.resolve(true);
    }

    return new Promise<boolean>((resolve) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | undefined;

      const onDone = () => {
        if (settled) {
          return;
        }
        settled = true;
        if (timer) {
          clearTimeout(timer);
        }
        resolve(true);
      };

      this.pendingWorkWaiters.push(onDone);

      timer = setTimeout(() => {
        if (settled) {
          return;
        }
        settled = true;
        this.pendingWorkWaiters = this.pendingWorkWaiters.filter((waiter) => waiter !== onDone);
        resolve(false);
      }, timeoutMs);
    });
  }

  notifyActivityChanged(): void {
    if (this.state !== 'draining') {
      return;
    }

    this.clearSettleTimer();

    if (!this.getSnapshot().isEmpty) {
      return;
    }

    this.settleTimer = setTimeout(() => {
      this.completeDrainIfEmpty();
    }, this.settleDelayMs);
  }

  async evacuateForests(): Promise<ForestEvacuationResult> {
    if (this.state !== 'draining') {
      return { evacuatedNow: 0, deferredAfterBattle: 0, failed: 0 };
    }

    if (this.evacuationInFlight) {
      return { evacuatedNow: 0, deferredAfterBattle: 0, failed: 0, inFlight: true };
    }

    this.evacuationInFlight = true;
    try {
      return await this.trackPendingWork(async () => {
        const initialForests = Object.values(arena.forests ?? {}).filter(
          (forest): forest is ForestService => Boolean(forest),
        );

        // Дожидаемся завершения уже запущенных обработчиков событий (например, createForestGame),
        // чтобы не закрыть поход прямо во время создания боя.
        await Promise.all(
          initialForests.map(async (forest) => {
            if (typeof forest.waitForPendingEvent === 'function') {
              await forest.waitForPendingEvent();
            }
          }),
        );

        if (this.state !== 'draining') {
          return { evacuatedNow: 0, deferredAfterBattle: 0, failed: 0 };
        }

        this.clearForestPvpSessionsFn();

        const forests = Object.values(arena.forests ?? {}).filter(
          (forest): forest is ForestService => Boolean(forest),
        );

        let evacuatedNow = 0;
        let deferredAfterBattle = 0;
        let failed = 0;

        for (const forest of forests) {
          if (this.state !== 'draining') {
            break;
          }

          if (forest.forest.state === ForestState.Finished) {
            continue;
          }

          if (forest.forest.state === ForestState.Battle) {
            forest.evacuateAfterBattle = true;
            deferredAfterBattle += 1;
            continue;
          }

          try {
            forest.currentEvent = undefined;
            await forest.endForest('exit');
            evacuatedNow += 1;
          } catch (error) {
            this.logger.error(`Maintenance: failed to evacuate forest ${forest.id}:`, error);
            failed += 1;
          }
        }

        return { evacuatedNow, deferredAfterBattle, failed };
      });
    } finally {
      this.evacuationInFlight = false;
    }
  }

  reset(): void {
    this.clearSettleTimer();
    this.notifyChatIds.clear();
    this.state = 'running';
    this.startedAt = null;
    this.readyAt = null;
    this.pendingWork = 0;
    this.resolvePendingWorkWaiters();
    this.evacuationInFlight = false;
  }

  private resolvePendingWorkWaiters(): void {
    if (this.pendingWorkWaiters.length === 0) {
      return;
    }
    const waiters = this.pendingWorkWaiters;
    this.pendingWorkWaiters = [];
    for (const waiter of waiters) {
      waiter();
    }
  }

  private clearSettleTimer(): void {
    if (this.settleTimer) {
      clearTimeout(this.settleTimer);
      this.settleTimer = undefined;
    }
  }

  private completeDrainIfEmpty(): void {
    this.settleTimer = undefined;

    if (this.state !== 'draining') {
      return;
    }

    if (!this.getSnapshot().isEmpty) {
      return;
    }

    this.state = 'ready';
    this.readyAt = this.now();
    const notifyChatIds = Array.from(this.notifyChatIds);
    this.notifyChatIds.clear();

    this.emit('ready', {
      snapshot: this.getSnapshot(),
      notifyChatIds,
    });
  }
}

export const maintenanceService = new MaintenanceService();
