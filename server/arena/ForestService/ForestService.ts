import EventEmitter from 'node:events';
import {
  FOREST_EVENT_INTERVALS,
  FOREST_EVENT_PER_PHASE,
  FOREST_EVENT_TIMEOUT,
  FOREST_JUNK_CHANCE,
  FOREST_JUNK_ITEMS,
  FOREST_LOOT_MAX_SLOWDOWN,
  FOREST_LOOT_SLOWDOWN_PER_ITEM,
  FOREST_MAX_EVENTS,
  ForestEventAction,
  type ForestEventResult,
  type ForestEventType,
  type ForestLoot,
  ForestPhase,
  ForestState,
  type ForestStatus,
  type GameResult,
  getForestRewardMultiplier,
  keys,
} from '@fwo/shared';
import mongoose, { type HydratedDocument } from 'mongoose';
import arena from '@/arena';
import { CharacterService } from '@/arena/CharacterService';
import ValidationError from '@/arena/errors/ValidationError';
import type GameService from '@/arena/GameService';
import MiscService from '@/arena/MiscService';
import { Player } from '@/arena/PlayersService';
import { deathEcho } from '@/arena/passiveSkills';
import { RewardService } from '@/arena/RewardService';
import type { Char } from '@/models/character';
import { type Forest, type ForestEventData, ForestModel } from '@/models/forest';
import { maintenanceService } from '@/services/maintenance/MaintenanceService';
import { withCharacterLock } from '@/utils/keyedLock';
import { getActionByType, getEventHandler, getRandomEvent } from './events';

const CHECK_INTERVAL = 2000; // Проверка каждую секунду

function clonePenalties(penalty: Char['penalty'] | undefined): Char['penalty'] {
  return (penalty ?? []).map((entry) => ({
    reason: entry.reason,
    date: new Date(entry.date),
  }));
}

function cloneContracts(contracts: Char['contracts'] | undefined): Char['contracts'] {
  return (contracts ?? []).map((contract) => {
    const source =
      typeof (contract as { toObject?: unknown }).toObject === 'function'
        ? (
            contract as unknown as {
              toObject: (options: { flattenMaps: boolean }) => Char['contracts'][number];
            }
          ).toObject({ flattenMaps: true })
        : contract;
    const components = source.components as unknown;
    return {
      ...source,
      components:
        components instanceof Map
          ? (Object.fromEntries(components.entries()) as Record<string, number>)
          : { ...((components as Record<string, number> | undefined) ?? {}) },
    };
  });
}

export class ForestService extends EventEmitter<{
  start: [forest: ForestService];
  event: [forest: ForestService, eventType: ForestEventType];
  eventResolved: [forest: ForestService, result: ForestEventResult];
  battleStart: [game: GameService];
  battleEnd: [game: GameService, victory: boolean];
  updateStatus: [status: ForestStatus];
  end: [forest: ForestService, reason: 'death' | 'maxTime' | 'exit', result: GameResult];
}> {
  forest!: HydratedDocument<Forest>;
  currentEvent?: ForestEventData;
  character!: CharacterService;
  player!: Player;
  private checkInterval?: Timer;
  private nextEventTime = 0; // Время до следующего события в миллисекундах
  currentGame?: GameService;
  escaping = false;
  evacuateAfterBattle = false;
  debuffLevel = 0;
  private battleRounds = 0;
  private junk: Record<string, number> = {};
  private paused = false;
  private isHandlingEvent = false;
  private pendingEventPromise?: Promise<void>;

  constructor(private playerId: string) {
    super();
  }

  static emitter = new EventEmitter<{
    start: [ForestService];
    end: [forest: ForestService, reason: 'death' | 'maxTime' | 'exit', result: GameResult];
  }>();

  get id() {
    return this.forest.id;
  }

  get isPaused() {
    return this.paused;
  }

  get isEventInProgress() {
    return this.isHandlingEvent;
  }

  async waitForPendingEvent(): Promise<void> {
    if (this.pendingEventPromise) {
      await this.pendingEventPromise;
    }
  }

  getPhase(): ForestPhase {
    const eventsCount = this.getEventsCount();
    if (eventsCount < FOREST_EVENT_PER_PHASE) {
      return ForestPhase.Edge;
    }
    if (eventsCount < FOREST_EVENT_PER_PHASE * 2) {
      return ForestPhase.Wilds;
    }

    return ForestPhase.Deep;
  }

  getEventsCount() {
    return this.forest.events.length;
  }

  // get player() {
  //   return arena.characters[this.playerId];
  // }

  /** Повышает шанс в зависимости от уровня лесного дебаффа */
  checkEventChance(chance: number) {
    if (this.debuffLevel) {
      return MiscService.chance(chance + deathEcho.chance[this.debuffLevel - 1] / 100);
    }

    return MiscService.chance(chance);
  }

  async createForest() {
    this.character = arena.characters[this.playerId];
    this.player = new Player(this.character);
    this.applyForestDebuff();

    if (!this.character) {
      throw new Error(`Character ${this.playerId} not found`);
    }

    this.forest = new ForestModel({
      player: this.playerId,
      state: ForestState.Waiting,
    });

    console.debug(`Forest debug:: ${this.id} create forest for player ${this.playerId}`);
    arena.forests[this.id] = this;

    // Установить forestId у персонажа
    this.character.forestID = this.id;

    ForestService.emitter.emit('start', this);
    this.emit('start', this);
    this.scheduleNextEvent();
    this.initHandlers();

    return this;
  }

  static getDebuffLevel(character: CharacterService) {
    const penalties = character.getPenalties('forest_death');
    return Math.min(penalties?.length, deathEcho.effect.length);
  }

  private applyForestDebuff() {
    this.debuffLevel = ForestService.getDebuffLevel(this.character);

    if (this.debuffLevel) {
      this.player.passiveSkills[deathEcho.name] = this.debuffLevel;
      deathEcho.cast(this.player);
    }
  }

  getLoot(): ForestLoot {
    return {
      gold: this.player.stats.collect.gold,
      exp: this.player.stats.collect.exp,
      components: { ...this.player.stats.collect.components },
      junk: { ...this.junk },
    };
  }

  shouldDropJunk(): boolean {
    return MiscService.chance(FOREST_JUNK_CHANCE[this.getPhase()]);
  }

  getRandomJunk(): string {
    return FOREST_JUNK_ITEMS[MiscService.randInt(0, FOREST_JUNK_ITEMS.length)];
  }

  getLootCount(): number {
    return Object.values(this.player.stats.collect.components).reduce(
      (sum, count) => sum + (count ?? 0),
      0,
    );
  }

  getSearchSpeedModifier(): number {
    const slowdown = Math.min(
      this.getLootCount() * FOREST_LOOT_SLOWDOWN_PER_ITEM,
      FOREST_LOOT_MAX_SLOWDOWN,
    );
    return Number((1 + slowdown / 100).toFixed(2));
  }

  private scheduleNextEvent() {
    const phase = this.getPhase();
    const interval = FOREST_EVENT_INTERVALS[phase];
    const baseTime = MiscService.randInt(interval.min, interval.max);
    this.nextEventTime = Math.round(baseTime * this.getSearchSpeedModifier());

    console.debug(
      `Forest debug:: ${this.id} next event in ${(this.nextEventTime / 1000).toFixed()} seconds`,
    );
  }

  private async triggerRandomEvent() {
    const eventType = getRandomEvent(this.getPhase());
    await this.createEvent(eventType);
  }

  async createEvent(eventType: ForestEventType) {
    console.debug(`Forest debug:: ${this.id} creating event ${eventType}`);

    this.currentEvent = {
      type: eventType,
      createdAt: new Date(),
      expiresAt: new Date(Date.now() + FOREST_EVENT_TIMEOUT),
      resolved: false,
      escaping: this.escaping,
    };
    this.forest.state = ForestState.Event;

    this.emit('event', this, eventType);
    this.emitStatus();
  }

  async handleEventAction(action: ForestEventAction): Promise<ForestEventResult> {
    if (maintenanceService.isEvacuatingForests()) {
      throw new ValidationError('Поход завершается из-за обновления сервера');
    }

    if (this.isHandlingEvent) {
      throw new ValidationError('Действие уже обрабатывается');
    }

    if (!this.currentEvent) {
      throw new ValidationError('Нет активного события');
    }

    if (this.forest.state !== ForestState.Event) {
      throw new ValidationError('Не в состоянии события');
    }

    this.isHandlingEvent = true;
    const currentEvent = this.currentEvent;
    const eventType = currentEvent.type;

    let finishPending!: () => void;
    this.pendingEventPromise = new Promise<void>((resolve) => {
      finishPending = resolve;
    });

    try {
      return await maintenanceService.trackPendingWork(async () => {
        console.debug(`Forest debug:: ${this.id} handling event action ${eventType} ${action}`);

        const handleEvent = getEventHandler(eventType);
        const result = await handleEvent(action, this);

        if (this.forest.state === ForestState.Finished) {
          return result;
        }

        // Сохраняем результат события
        this.forest.events.push({
          ...currentEvent,
          resolved: result.resolved,
          action: action,
          result: JSON.stringify(result),
        });
        this.currentEvent = undefined;

        if (this.forest.state === ForestState.Event) {
          this.forest.state = ForestState.Waiting;
        }

        if (result.reward) {
          await this.applyRewards(result.reward, result);
        }

        if (result.resolved && this.forest.state === ForestState.Waiting) {
          this.scheduleNextEvent();
        }

        this.emit('eventResolved', this, result);
        this.emitStatus();

        return result;
      });
    } finally {
      this.isHandlingEvent = false;
      this.pendingEventPromise = undefined;
      finishPending();
    }
  }

  async startBattle(game: GameService, reward: Partial<GameResult>) {
    if (this.forest.state === ForestState.Finished) {
      console.warn(`Forest debug:: ${this.id} ignoring startBattle on finished forest`);
      return;
    }

    console.debug(`Forest debug:: ${this.id} starting battle`);

    this.paused = false;
    this.currentEvent = undefined;
    this.forest.state = ForestState.Battle;

    this.currentGame = game;
    this.character.gameId = game.info.id;

    game.on('end', async () => {
      await this.handleBattleEnd(game, reward);
    });

    setTimeout(() => {
      if (this.forest.state === ForestState.Battle) {
        this.emit('battleStart', game);
      }
    }, 3000);
  }

  async handleBattleEnd(game: GameService, reward: Partial<GameResult>) {
    console.debug(`Forest debug:: ${this.id} battle ended`);

    this.currentGame = undefined;
    this.character.gameId = '';
    this.battleRounds += game.history.roundsCount;

    const playerAlive = game.players.aliveNonBotPlayers.some((p) => p.id === this.playerId);

    this.emit('battleEnd', game, playerAlive);

    if (!playerAlive) {
      // Игрок умер
      await this.endForest('death');
    } else {
      await this.applyRewards(reward);
      if (this.forest.state === ForestState.Finished) {
        return;
      }
      // Игрок выжил, увеличиваем счётчик побед
      this.forest.battlesWon++;
      if (this.evacuateAfterBattle) {
        this.paused = false;
        await this.endForest('exit');
        return;
      }
      this.paused = false;
      this.forest.state = ForestState.Waiting;
      this.scheduleNextEvent();
      this.emitStatus();
    }
  }

  private getRewardMultiplier(): number {
    return getForestRewardMultiplier(this.character.lvl);
  }

  private async applyRewards(reward: ForestEventResult['reward'], eventResult?: ForestEventResult) {
    if (!reward) return;

    const multiplier = this.getRewardMultiplier();
    let hadDroppedComponent = false;
    let hadExpectedComponent = false;

    // Применяем компоненты (для 5+ lvl каждая единица падает с шансом = multiplier)
    if (reward.components) {
      for (const component of keys(reward.components)) {
        const amount = reward.components[component] ?? 0;
        if (amount <= 0) continue;
        hadExpectedComponent = true;

        let finalAmount = amount;
        if (multiplier < 1) {
          finalAmount = 0;
          for (let i = 0; i < amount; i++) {
            if (MiscService.chance(multiplier * 100)) {
              finalAmount++;
            }
          }
        }

        if (finalAmount > 0) {
          hadDroppedComponent = true;
          this.player.stats.addComponent(component, finalAmount);
          reward.components[component] = finalAmount;
          if (eventResult && finalAmount !== amount) {
            eventResult.message = eventResult.message.replace(String(amount), String(finalAmount));
          }
        } else {
          delete reward.components[component];
        }
      }

      if (eventResult && hadExpectedComponent && !hadDroppedComponent && !reward.gold) {
        eventResult.message =
          'Для твоего уровня добыча в лесу снижена — ничего полезного не удалось получить.';
      }
    }

    // Применяем золото
    if (reward.gold) {
      const origGold = reward.gold;
      const finalGold = Math.floor(origGold * multiplier);
      reward.gold = finalGold;
      if (finalGold > 0) {
        this.player.stats.addGold(finalGold);
        if (eventResult && finalGold !== origGold) {
          eventResult.message = eventResult.message.replace(String(origGold), String(finalGold));
        }
      } else if (eventResult && !hadDroppedComponent) {
        eventResult.message =
          'Для твоего уровня добыча в лесу снижена — ничего полезного не удалось получить.';
      }
    }

    // Сохраняем бесполезные находки только для отображения в текущем походе (не влияют на вес и не начисляются)
    if (reward.junk) {
      this.junk[reward.junk] = (this.junk[reward.junk] ?? 0) + 1;
    }

    // Применяем HP
    if (reward.hp) {
      this.player.stats.up('hp', reward.hp);

      // Проверка на смерть
      if (this.player.stats.val('hp') <= 0) {
        await this.endForest('death');
        return;
      }
    }
  }

  async handleEventTimeout() {
    if (!this.currentEvent || this.isHandlingEvent) return;

    console.debug(`Forest debug:: ${this.id} event timeout`);

    // Игрок прошёл мимо
    try {
      await this.handleEventAction(ForestEventAction.PassBy);
    } catch (e) {
      console.error(`Forest debug:: ${this.id} failed to handle event timeout:`, e);
    }
  }

  private initHandlers() {
    this.checkInterval = setInterval(() => this.tick(), CHECK_INTERVAL);
  }

  tick() {
    switch (this.forest.state) {
      case ForestState.Waiting:
        if (!this.paused) {
          void this.tickWaiting();
        }
        break;
      case ForestState.Event:
        void this.tickEvent();
        break;
    }
  }

  async tickWaiting() {
    // Уменьшаем время до следующего события
    this.nextEventTime -= CHECK_INTERVAL;

    if (this.nextEventTime <= 0) {
      const isEnd = this.checkEndForest();

      if (!isEnd) {
        await this.triggerRandomEvent();
      }
    }

    this.emitStatus();
  }

  private checkEndForest() {
    const eventsCount = this.getEventsCount();
    if (eventsCount > FOREST_MAX_EVENTS) {
      console.debug(`Forest debug:: ${this.id} max time reached, ending forest`);
      this.endForest('maxTime');
      return true;
    }

    if (this.escaping) {
      const escapingEvents = this.forest.events.filter(({ escaping }) => escaping);

      if (escapingEvents.length) {
        this.endForest('exit');
        return true;
      }
    }

    return false;
  }

  async tickEvent() {
    // Проверяем timeout события
    if (this.currentEvent && !this.isHandlingEvent && new Date() > this.currentEvent.expiresAt) {
      await this.handleEventTimeout();
    }
  }

  getStatus(): ForestStatus {
    return {
      id: this.id,
      playerId: this.playerId,
      state: this.forest.state,
      currentEvent: this.currentEvent
        ? {
            type: this.currentEvent.type,
            availableActions: getActionByType(this.currentEvent.type),
            expiresAt: this.currentEvent.expiresAt,
          }
        : undefined,
      status: this.player.getStatus(),
      phase: this.getPhase(),
      escaping: this.escaping,
      loot: this.getLoot(),
      searchSpeedModifier: this.getSearchSpeedModifier(),
    };
  }

  private emitStatus() {
    this.emit('updateStatus', this.getStatus());
  }

  async exitForest() {
    console.debug(`Forest debug:: ${this.id} player exit forest`);
    this.escaping = true;

    this.scheduleNextEvent();
    this.emitStatus();
    // await this.endForest('exit');
  }

  pauseForest() {
    this.paused = true;
  }

  unpauseForest() {
    this.paused = false;
  }

  resumeForest() {
    this.paused = false;
    if (this.forest.state === ForestState.Finished) {
      return;
    }

    this.currentEvent = undefined;
    this.forest.state = ForestState.Waiting;
    this.scheduleNextEvent();
    this.emitStatus();
  }

  resolveExternalEvent(result: ForestEventResult) {
    if (this.forest.state === ForestState.Finished) {
      return;
    }

    this.paused = false;

    if (this.currentEvent) {
      this.forest.events.push({
        ...this.currentEvent,
        resolved: result.resolved,
        result: JSON.stringify(result),
      });
      this.currentEvent = undefined;
    } else {
      const lastEvent = this.forest.events.at(-1);
      if (lastEvent && !lastEvent.resolved) {
        lastEvent.resolved = result.resolved;
        lastEvent.result = JSON.stringify(result);
      }
    }

    if (this.forest.state !== ForestState.Battle) {
      this.forest.state = ForestState.Waiting;
      this.scheduleNextEvent();
    }

    this.emit('eventResolved', this, result);
    this.emitStatus();
  }

  async endForest(reason: 'death' | 'maxTime' | 'exit') {
    if (this.forest.state === ForestState.Finished) {
      return;
    }

    await maintenanceService.trackPendingWork(async () => {
      console.debug(`Forest debug:: ${this.id} ending forest`, reason);

      if (this.checkInterval) {
        clearInterval(this.checkInterval);
        this.checkInterval = undefined;
      }

      this.forest.state = ForestState.Finished;
      this.forest.ended = true;
      this.forest.died = reason === 'death';
      try {
        await this.forest.save();
      } catch (e) {
        console.error(`Forest debug:: ${this.id} failed to save forest:`, e);
      }

      // Обновляем персонажа
      this.character.forestID = '';
      const lastForest = new Date();

      const winner = reason !== 'death';
      const gold = winner ? this.player.stats.collect.gold : 0;
      const components = winner ? this.player.stats.collect.components : {};
      const vigorExp = RewardService.calculateVigorExp(
        this.character,
        this.player.stats.collect.exp,
      );
      const exp = Math.floor(vigorExp * this.getRewardMultiplier());
      const vigor = this.battleRounds > 0 ? -this.battleRounds : undefined;
      const eventsCount = this.getEventsCount();

      const result: GameResult = {
        player: this.player.toObject(),
        exp,
        gold,
        components,
        winner,
        alive: winner,
      };

      delete arena.forests?.[this.id];

      await withCharacterLock(this.character.id, async () => {
        const resourcesSnapshot = this.character.resources.snapshot();
        const penaltySnapshot = clonePenalties(this.character.charObj.penalty);
        const contractsSnapshot = cloneContracts(this.character.charObj.contracts);
        const lastForestSnapshot = this.character.charObj.lastForest;

        const restoreCharacterCache = () => {
          this.character.resources.restore(resourcesSnapshot);
          this.character.charObj.penalty = clonePenalties(penaltySnapshot);
          this.character.charObj.contracts = cloneContracts(contractsSnapshot);
          this.character.charObj.lastForest = lastForestSnapshot;
        };

        try {
          await mongoose.connection.transaction(async (session) => {
            // Драйвер может повторить колбэк при временной ошибке — перед попыткой
            // возвращаем кэш персонажа к снимку, чтобы не применить изменения дважды.
            restoreCharacterCache();

            await this.character.setLastForest(lastForest, session);

            if (!winner) {
              await this.character.updatePenalty('forest_death', 60, session);
            }

            await this.character.resources.addResources({ gold, exp, components, vigor }, session);

            // Обновление лесных контрактов (после завершения, одним накопленным счётчиком)
            await this.character.quests.updateForestContractProgress(eventsCount, session);
          });
        } catch (e) {
          // Транзакция откатила изменения в БД — синхронизируем кэш со снимком.
          restoreCharacterCache();
          throw e;
        }
      });

      ForestService.emitter.emit('end', this, reason, result);

      this.emit('end', this, reason, result);
      this.removeAllListeners();
    });
  }

  static isPlayerInForest(playerId: string): boolean {
    const char = arena.characters[playerId];
    return Boolean(char?.forestID);
  }

  static async getForestByCharacterId(characterId: string): Promise<ForestService | undefined> {
    const char = await CharacterService.getCharacterById(characterId);
    if (char?.forestID) {
      return arena.forests[char.forestID];
    }
    return undefined;
  }
}
