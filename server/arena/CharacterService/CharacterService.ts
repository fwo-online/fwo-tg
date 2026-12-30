import { AsyncLocalStorage } from 'node:async_hooks';
import {
  type BranchKey,
  type Character,
  type CharacterClass,
  type CharacterPublic,
  type ItemComponent,
  ItemWear,
  MAGIC_BRANCHES,
} from '@fwo/shared';
import type { ClientSession, UpdateQuery } from 'mongoose';
import {
  activateAnyCharacter,
  activateCharacter,
  createCharacter,
  deactivateOtherCharacters,
  findCharacter,
  findCharacters,
  removeCharacter,
  updateCharacter,
} from '@/api/character';
import arena from '@/arena';
import { CharacterAttributes } from '@/arena/CharacterService/CharacterAttributes';
import { CharacterPerformance } from '@/arena/CharacterService/CharacterPerformance';
import { CharacterQuests } from '@/arena/CharacterService/CharacterQuests';
import { calculateLvl, calculateNextLvlExp } from '@/arena/CharacterService/utils/calculateLvl';
import { toPublicObject } from '@/arena/CharacterService/utils/toPublicObject';
import { ClanService } from '@/arena/ClanService';
import config from '@/arena/config';
import { profsData } from '@/data/profs';
import type { Char } from '@/models/character';
import { type Item, ItemModel } from '@/models/item';
import { withOwnerLock } from '@/utils/keyedLock';
import { mergeNumbersWith } from '@/utils/mergeNumbersWith';
import { CharacterInventory } from './CharacterInventory';
import { CharacterResources } from './CharacterResources';

/**
 * Конструктор персонажа
 * @todo сюда нужны будет get/set функции для intreface части
 * @todo Сейчас массив arena.player не является массивом объектов Character,
 * нужно переработать
 */

/**
 * Класс описывающий персонажа внутри игры
 */
export class CharacterService {
  mm: { status?: string; time?: number };
  inventory: CharacterInventory;
  resources: CharacterResources;
  attributes: CharacterAttributes;
  performance: CharacterPerformance;
  quests: CharacterQuests;

  /**
   * Конструктор игрока
   */
  constructor(
    public charObj: Char,
    isBot = false,
  ) {
    this.inventory = new CharacterInventory(this);
    this.resources = new CharacterResources(this);
    this.attributes = new CharacterAttributes(this);
    this.performance = new CharacterPerformance(this);
    this.quests = new CharacterQuests(this);
    this.charObj = charObj;
    this.mm = {};
    this.isBot = isBot;
  }

  wasLvlUp = false;
  autoreg = false;
  towerID = '';
  forestID = '';
  isBot = false;
  private batchState = new AsyncLocalStorage<{ depth: number; dirty: boolean }>();

  private static inFlightByOwner = new Map<string, Promise<CharacterService>>();
  private static inFlightById = new Map<string, Promise<CharacterService>>();

  get id() {
    return this.charObj.id.toString();
  }

  get prof() {
    return this.charObj.prof;
  }

  get class() {
    return this.charObj.prof as CharacterClass;
  }

  get lvl(): number {
    return calculateLvl(this.charObj.exp);
  }

  get owner() {
    return this.charObj.owner;
  }

  get nickname() {
    return this.charObj.nickname;
  }

  get magics() {
    return Object.freeze(this.charObj.magics);
  }

  get branches(): BranchKey[] {
    return this.charObj.branches ?? [];
  }

  get skills() {
    return Object.freeze(this.charObj.skills);
  }

  get passiveSkills() {
    const characterPassiveSkills = structuredClone(this.charObj.passiveSkills);
    const itemPassiveSkills = structuredClone(this.inventory.passiveSkills);

    return Object.freeze({
      fatesMiss: 1,
      divineWill: 1,
      // @FIXME staticProtect:: chance 0, attack 0 protect 27 ratio 0
      // staticProtect: 1,
      ...mergeNumbersWith(characterPassiveSkills, itemPassiveSkills, Math.max),
    });
  }

  get clan() {
    return this.charObj.clan;
  }

  get items(): Item[] {
    return this.inventory.items;
  }

  /** Суммарное количество опыта, требуемое для следующего уровня */
  get nextLvlExp() {
    return 2 ** (this.lvl - 1) * 1000 * config.lvlRatio;
  }

  get favoriteMagicList() {
    return this.charObj.favoriteMagicList;
  }

  /** @type {string[]} */
  set favoriteMagicList(value) {
    this.charObj.favoriteMagicList = value;
  }

  get lastFight() {
    return this.charObj.lastFight;
  }

  get lastTower() {
    return this.charObj.lastTower;
  }

  set lastTower(value) {
    this.charObj.lastTower = value;
  }

  get towerAvailable() {
    return this.charObj.towerAvailable;
  }

  set towerAvailable(value) {
    this.charObj.towerAvailable = value;
  }

  get activeTitle() {
    return this.charObj.activeTitle;
  }

  set activeTitle(value: string | undefined) {
    this.charObj.activeTitle = value;
  }

  get unlockedTitles(): string[] {
    return this.charObj.unlockedTitles ?? [];
  }

  async changeNickname(newNickname: string) {
    this.charObj.nickname = newNickname;
    await this.saveToDb();
  }

  /**
   * @param {string} reason
   */
  getPenaltyDate(reason: string) {
    const penalty = this.charObj.penalty.find((p) => p.reason === reason);
    if (penalty && penalty.date.valueOf() > Date.now()) {
      return penalty.date;
    }
    return false;
  }

  getPenalties(reason: string) {
    return this.charObj.penalty.filter(
      (penalty) => penalty.reason === reason && penalty.date.valueOf() > Date.now(),
    );
  }

  /**
   * @param {string} reason
   * @param {number} minutes
   */
  async updatePenalty(reason: string, minutes: number) {
    const date = new Date();
    date.setHours(date.getHours(), date.getMinutes() + minutes);

    const penalty = { reason, date };
    const index = this.charObj.penalty.findIndex((p) => p.reason === reason);

    if (index === -1) {
      this.charObj.penalty.push(penalty);
    } else {
      this.charObj.penalty[index] = penalty;
    }
    this.cleanUpPenalties();
    await this.saveToDb();
  }

  private cleanUpPenalties() {
    this.charObj.penalty = this.charObj.penalty.filter(({ date }) => date.valueOf() > Date.now());
  }

  /**
   * @param {Clan} clan
   */
  async joinClan(clan) {
    this.charObj.clan = clan;
    await this.saveToDb();
    return this;
  }

  async leaveClan() {
    this.charObj.clan = undefined;
    await this.updatePenalty('clan_leave', 5 * 24 * 60);
  }

  /**
   * @desc Получает идентификатор игры из charId участника
   * @return gameId идентификатор игры
   */
  get gameId() {
    return this.mm.status || '';
  }

  /**
   * Setter gameId
   * @param newStatus новый статус mm персонажа
   */
  set gameId(newStatus) {
    this.mm.status = newStatus;
  }

  get currentGame() {
    return arena.games[this.gameId];
  }

  get currentTower() {
    return arena.towers[this.towerID];
  }

  get currentForest() {
    return arena.forests[this.forestID];
  }

  get lastForest() {
    return this.charObj.lastForest;
  }

  set lastForest(value: Date | null) {
    this.charObj.lastForest = value;
  }

  /** Создать активного персонажа со стартовым снаряжением. */
  static async createCharacter(
    charObj: Pick<Char, 'nickname' | 'prof' | 'sex' | 'owner' | 'harks' | 'magics'>,
  ) {
    return withOwnerLock(charObj.owner, async () => {
      await deactivateOtherCharacters(charObj.owner);
      // Synchronize existing instances before creating the new active character.
      for (const cached of Object.values(arena.characters)) {
        if (cached.owner === charObj.owner) {
          cached.charObj.active = false;
        }
      }

      const character = await createCharacter(charObj);
      const item = await ItemModel.firstCreate(character);
      await updateCharacter(character.id, {
        items: [item],
        equipment: { [ItemWear.MainHand]: item },
      });

      return findCharacter({ _id: character.id });
    });
  }

  /**
   * Загрузка чара в память
   * @param {string} owner идентификатор пользователя в TG (tgId)
   */
  static async getCharacter(owner: string) {
    for (const cached of Object.values(arena.characters)) {
      if (cached.owner === owner && cached.charObj.active) {
        return cached;
      }
    }

    const inFlight = this.inFlightByOwner.get(owner);
    if (inFlight) {
      return inFlight;
    }

    const promise = (async () => {
      try {
        const charFromDb = await findCharacter({ owner, active: true });

        const cachedChar = arena.characters[charFromDb.id];
        if (cachedChar) {
          cachedChar.charObj.active = true;
          return cachedChar;
        }

        const char = new CharacterService(charFromDb);
        arena.characters[char.id] = char;
        return char;
      } finally {
        this.inFlightByOwner.delete(owner);
      }
    })();

    this.inFlightByOwner.set(owner, promise);
    return promise;
  }

  /**
   * Получить всех персонажей пользователя
   * @param owner идентификатор пользователя в TG (tgId)
   */
  static async getAllCharacters(owner: string) {
    const chars = await findCharacters({ owner });

    return chars.map((char) => {
      const id = char._id.toString();
      const cached = arena.characters[id];
      if (cached) {
        // Обновить active из БД — кеш мог устареть после activate/create
        cached.charObj.active = char.active;
        return cached;
      }

      const instance = new CharacterService(char as unknown as Char);
      arena.characters[id] = instance;
      return instance;
    });
  }

  /**
   * Загрузка чара в память
   * @param {string} id идентификатор пользователя
   */
  static async getCharacterById(id: string) {
    const cachedChar = arena.characters[id];
    if (cachedChar) {
      return cachedChar;
    }

    const inFlight = this.inFlightById.get(id);
    if (inFlight) {
      return inFlight;
    }

    const promise = (async () => {
      try {
        const charFromDb = await findCharacter({ _id: id });

        const cachedAfterAwait = arena.characters[id];
        if (cachedAfterAwait) {
          return cachedAfterAwait;
        }

        const char = new CharacterService(charFromDb);
        arena.characters[id] = char;
        return char;
      } finally {
        this.inFlightById.delete(id);
      }
    })();

    this.inFlightById.set(id, promise);
    return promise;
  }

  /**
   * Возвращает объект игры по Id чара
   * @param {String} charId идентификатор чара;
   * @return {this} Объект игры
   * @todo нужно перенести это не в static а во внутрь экземпляра класса
   */
  static getGameFromCharId(charId: string) {
    const { gameId } = arena.characters[charId];
    if (arena.games[gameId]) {
      return arena.games[gameId];
    }
    throw Error('gameId_error');
  }

  /**
   * Функция получения новой магии
   * @param magicId идентификатор магии
   * @param lvl уровень проученной магии
   */
  async learnMagic(magicId: string, lvl: number) {
    this.charObj.magics = {
      ...this.charObj.magics,
      [magicId]: lvl,
    };
    // опасный тест
    await this.saveToDb();
  }

  async setBranches(branches: BranchKey[]) {
    this.charObj.branches = branches;
    await this.saveToDb();
  }

  async resetMagics() {
    this.charObj.magics = { ...(profsData[this.prof].mag ?? {}) };
    // Reset of spells must not discard physical specializations.
    this.charObj.branches = this.branches.filter((branch) => !(branch in MAGIC_BRANCHES));
    await this.saveToDb();
  }

  /**
   * Получение нового умения
   * @param {string} skillId идентификатор умения
   * @param {number} lvl уровень проученного умения
   */
  async learnSkill(skillId: string, lvl: number) {
    this.charObj.skills = {
      ...this.charObj.skills,
      [skillId]: lvl,
    };
    await this.saveToDb();
  }

  async learnPassiveSkill(skillId: string, lvl: number) {
    this.charObj.passiveSkills = {
      ...this.charObj.passiveSkills,
      [skillId]: lvl,
    };

    await this.saveToDb();
  }

  /**
   * Выполняет блок мутаций персонажа, объединяя все вызовы save()/saveToDb() внутри в один запрос в БД.
   */
  async batchSave<T>(fn: () => Promise<T> | T): Promise<T> {
    const existingBatch = this.batchState.getStore();
    if (existingBatch) {
      existingBatch.depth++;
      try {
        return await fn();
      } finally {
        existingBatch.depth--;
      }
    }

    const batch = { depth: 1, dirty: false };
    const result = await this.batchState.run(batch, fn);

    if (batch.dirty) {
      await this.flushSaveToDb();
    }

    return result;
  }

  /**
   * Сохраняет состояние чара в базу
   * @param {import('mongoose').UpdateQuery<import ('@/models/character').Char>} [query]
   */
  async save(query: UpdateQuery<Char>, session?: ClientSession) {
    const batch = this.batchState.getStore();
    if (batch && batch.depth > 0) {
      batch.dirty = true;
      return;
    }
    console.log('Saving char :: id', this.id);
    try {
      return await updateCharacter(this.id, query, session);
    } catch (e) {
      console.error('Fail on CharSave:', e);
      throw e;
    }
  }

  /**
   * Сохраняет состояние чара в базу
   * @todo важная функция которая сохраняет параметры чара в базу
   * @deprecated
   */
  async saveToDb(session?: ClientSession) {
    const batch = this.batchState.getStore();
    if (batch && batch.depth > 0) {
      batch.dirty = true;
      return;
    }
    return this.flushSaveToDb(session);
  }

  private async flushSaveToDb(session?: ClientSession) {
    try {
      if (this.isBot) {
        return;
      }
      console.log('Saving char :: id', this.id);
      const { clan, lastFight, lastTower, lastForest, towerAvailable } = this;
      const { gold, components, exp, free, bonus, vigor } = this.resources;
      const { items, equipment } = this.inventory;

      return await updateCharacter(
        this.id,
        {
          nickname: this.charObj.nickname,
          gold,
          exp,
          magics: this.charObj.magics,
          branches: this.charObj.branches,
          bonus,
          skills: this.charObj.skills,
          clan,
          passiveSkills: this.charObj.passiveSkills,
          components,
          penalty: this.charObj.penalty,
          free,
          statistics: this.charObj.statistics,
          psr: this.charObj.psr,
          harks: this.charObj.harks,
          items,
          equipment,
          lastFight,
          lastTower,
          lastForest,
          towerAvailable,
          notificationSettings: this.charObj.notificationSettings,
          contracts: this.charObj.contracts,
          contractsGeneratedAt: this.charObj.contractsGeneratedAt,
          activeTitle: this.charObj.activeTitle,
          unlockedTitles: this.charObj.unlockedTitles,
          claimedAchievements: this.charObj.claimedAchievements,
          vigor,
        },
        session,
      );
    } catch (e) {
      console.error('Fail on CharSave:', e);
      throw e;
    }
  }

  async remove() {
    await withOwnerLock(this.owner, async () => {
      if (this.clan?.owner._id.equals(this.id)) {
        await ClanService.removeClan(this.clan.id, this.id);
      } else if (this.clan) {
        await ClanService.leaveClan(this.clan.id, this.id);
      }

      await removeCharacter(this.id);
      this.charObj.deleted = true;
      this.charObj.active = false;
      delete arena.characters[this.id];

      // Авто-активация другого персонажа, если есть
      await activateAnyCharacter(this.owner);
    });
  }

  /**
   * Сделать этого персонажа активным (деактивирует остальных)
   */
  async activate() {
    await withOwnerLock(this.owner, async () => {
      // Деактивировать всех остальных персонажей этого пользователя в БД
      await deactivateOtherCharacters(this.owner, this.id);

      // Активировать текущего
      await activateCharacter(this.id);
      this.charObj.active = true;

      // Синхронизировать кеш, не удаляя инстансы: они могут участвовать в бою/башне/лесу.
      for (const [id, cached] of Object.entries(arena.characters)) {
        if (cached.owner === this.owner && id !== this.id) {
          cached.charObj.active = false;
        }
      }
    });
  }

  toObject(): Character {
    return {
      id: this.id,
      owner: this.owner,
      name: this.nickname,
      class: this.prof as CharacterClass,
      attributes: this.attributes.attributes,
      magics: this.magics,
      branches: this.branches,
      skills: this.skills,
      passiveSkills: this.passiveSkills,
      clan: this.clan ? ClanService.toPublicObject(this.clan) : undefined,
      free: this.resources.free,
      bonus: this.resources.bonus,
      gold: this.resources.gold,
      lvl: this.lvl,
      exp: this.resources.exp,
      nextLvlExp: calculateNextLvlExp(this.lvl),
      psr: this.performance.psr,
      dynamicAttributes: this.attributes.getDynamicAttributes(),
      game: this.currentGame?.info.id,
      tower: this.currentTower?.id,
      forest: this.forestID || undefined,
      statistics: this.performance.statistics,
      components: Object.fromEntries(this.resources.components.entries()) as Record<
        ItemComponent,
        number
      >,
      notificationSettings: this.charObj.notificationSettings,
      active: this.charObj.active,
      activeTitle: this.charObj.activeTitle || undefined,
      unlockedTitles: this.unlockedTitles,
      vigor: {
        energy: this.resources.vigor?.energy ?? 100,
      },
      ...this.inventory.toObject(),
    };
  }

  toPublicObject(): CharacterPublic {
    return toPublicObject(this.charObj);
  }

  static toPublicObject(charObj: Char): CharacterPublic {
    return toPublicObject(charObj);
  }
}
