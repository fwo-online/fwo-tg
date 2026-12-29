import { EventEmitter } from 'node:events';
import type { GameType } from '@fwo/shared';
import { difference, mapValues } from 'es-toolkit';
import { every, forEach } from 'es-toolkit/compat';
import ValidationError from '@/arena/errors/ValidationError';
import { maintenanceService } from '@/services/maintenance/MaintenanceService';
import {
  LadderQueue,
  PracticeQueue,
  type Queue,
  type QueueItem,
  TowerQueue,
} from './Constuructors/QueueConstrucror';
import config from './config';

/**
 * MatchMaking system
 * @module Service/MatchMaking
 * @description Класс объекта MM, для сбора игр
 * */

/**
 * Общий класс объекта MatchMaking
 */
class MatchMaking extends EventEmitter<{
  list: [players: Record<GameType, QueueItem[]>];
  push: [player: QueueItem];
  pull: [player: QueueItem];
  timeout: [player: QueueItem];
}> {
  allQueue: Record<GameType, Queue> = {
    practice: new PracticeQueue(),
    tower: new TowerQueue(),
    ladder: new LadderQueue(),
  };
  timers: Partial<Record<GameType, NodeJS.Timer>> = {};
  playerAttempts: Record<string, number[]> = {};
  searchTimeoutTimers: Record<string, NodeJS.Timer> = {};

  /**
   * Удаление объекта игрока в очередь поиска
   * @param id id чара в поиске
   */
  pull(id: string) {
    // Очищаем таймер поиска
    this.clearSearchTimeout(id);

    Object.entries(this.allQueue).forEach(([type, queue]) => {
      const index = queue.items.findIndex((item) => id === item.id);
      if (index !== -1) {
        const [item] = queue.items.splice(index, 1);
        this.emit('pull', item);
        this.list();
        this.main(type as GameType);
      }
    });
    console.debug('MM pull debug', id);
  }

  /**
   * Добавление объекта игрока в очередь поиска
   * @param obj Объект запроса поиска {charId,psr,startTime}
   */
  push(item: QueueItem) {
    this.validate(item);

    const queue = this.allQueue[item.queue];
    queue.push(item);

    if (item.queue === 'practice') {
      /** @todo убрать хак, когда игры будут в отдельных каналах */
      return maintenanceService.trackPendingWork(() => queue.start());
    }

    // Запускаем таймер на автоматический выход из очереди
    this.startSearchTimeout(item);

    this.emit('push', item);
    this.list();
    this.main(item.queue);
  }

  validate(item: QueueItem) {
    if (maintenanceService.isMaintenanceActive()) {
      throw new ValidationError('Сервер готовится к обновлению. Новые бои временно закрыты.');
    }

    forEach(this.allQueue, (queue) => {
      if (queue.items.some(({ id }) => id === item.id)) {
        throw new ValidationError('Ты уже стоишь в очереди');
      }
    });
    this.allQueue[item.queue].validate?.(item);

    const now = Date.now();

    this.playerAttempts[item.id] = (this.playerAttempts[item.id] || []).filter(
      (timestamp) => now - timestamp < 5 * 60 * 1000,
    );

    if (this.playerAttempts[item.id].length >= 5) {
      throw new ValidationError('Слишком много попыток, попобуй позднее');
    }

    this.playerAttempts[item.id].push(now);
  }

  /**
   * Запускает таймер автоматического выхода из очереди
   * @param item Объект игрока в очереди
   */
  private startSearchTimeout(item: QueueItem) {
    this.searchTimeoutTimers[item.id] = setTimeout(() => {
      // Проверяем, что игрок все еще в очереди
      const queue = this.allQueue[item.queue];
      const stillInQueue = queue.items.some(({ id }) => id === item.id);

      if (stillInQueue) {
        this.emit('timeout', item);
        this.pull(item.id);
      }
    }, config.searchTimeout);
  }

  /**
   * Очищает таймер автоматического выхода из очереди
   * @param id id игрока
   */
  private clearSearchTimeout(id: string) {
    if (this.searchTimeoutTimers[id]) {
      clearTimeout(this.searchTimeoutTimers[id]);
      delete this.searchTimeoutTimers[id];
    }
  }

  list() {
    this.emit(
      'list',
      mapValues(this.allQueue, (queue) => queue.items),
    );
  }

  /**
   * Функция остановки системы подбора игроков
   */
  stop(type: GameType) {
    if (this.timers[type]) {
      clearTimeout(this.timers[type]);
      delete this.timers[type];
    }
  }

  /**
   * Очищает все очереди поиска без рассылки событий 'pull' в общий канал
   */
  clearAllQueues(): number {
    let removedCount = 0;

    (Object.keys(this.allQueue) as GameType[]).forEach((type) => {
      this.stop(type);
      const queue = this.allQueue[type];
      for (const item of queue.items) {
        this.clearSearchTimeout(item.id);
      }
      removedCount += queue.items.length;
      queue.items = [];
    });

    this.list();
    return removedCount;
  }

  /**
   * Добавляем игроков в комнату
   */
  async start(type: GameType) {
    if (maintenanceService.isMaintenanceActive()) {
      return;
    }

    const queue = this.allQueue[type];
    if (queue.checkStatus()) {
      await maintenanceService.trackPendingWork(async () => {
        // Запоминаем игроков до старта
        const playersBeforeStart = queue.items.map(({ id }) => id);

        await queue.start();

        // Находим игроков, которые начали игру (их больше нет в очереди)
        const playersAfterStart = queue.items.map(({ id }) => id);
        const playersStartedGame = difference(playersBeforeStart, playersAfterStart);

        // Очищаем таймеры для игроков, которые начали игру
        playersStartedGame.forEach((id) => this.clearSearchTimeout(id));

        this.list();
      });
    }
  }

  /**
   * Запускаем очистку и создаём новую очередь
   */
  reset(type: GameType) {
    const queue = this.allQueue[type];
    queue.open = true;
    this.main(type);
  }

  /**
   * Основная функции работы с очередями
   */
  main(type: GameType) {
    this.stop(type);
    if (maintenanceService.isMaintenanceActive()) {
      return;
    }
    const queue = this.allQueue[type];
    /** @todo проверять только текущий тип очереди, когда башня будет в отдельных каналах  */
    if (every(this.allQueue, (queue) => queue.open) && queue.checkStatus()) {
      this.timers[type] = setTimeout(() => {
        this.start(type);
      }, config.startGameTimeout);
    }
  }
}

const matchMaking = new MatchMaking();
export default matchMaking;
