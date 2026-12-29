import {
  type BranchKey,
  type Character,
  type CharacterClass,
  type CharacterPublic,
  DEFAULT_NOTIFICATION_SETTINGS,
  type ItemComponent,
  ItemWear,
  MAGIC_BRANCHES,
} from '@fwo/shared';
import type { ClientSession, QueryFilter, UpdateQuery } from 'mongoose';
import {
  activateAnyCharacter,
  activateCharacter,
  createCharacter,
  deactivateOtherCharacters,
  findCharacter,
  findCharacters,
  removeCharacter,
  updateCharacter,
  updateCharacterIf,
} from '@/api/character';
import arena from '@/arena';
import { CharacterAttributes } from '@/arena/CharacterService/CharacterAttributes';
import { CharacterPerformance } from '@/arena/CharacterService/CharacterPerformance';
import { CharacterQuests } from '@/arena/CharacterService/CharacterQuests';
import { calculateLvl, calculateNextLvlExp } from '@/arena/CharacterService/utils/calculateLvl';
import { toPublicObject } from '@/arena/CharacterService/utils/toPublicObject';
import { ClanService } from '@/arena/ClanService';
import config from '@/arena/config';
import ValidationError from '@/arena/errors/ValidationError';
import type { Char } from '@/models/character';
import { type Item, ItemModel } from '@/models/item';
import { applyCharacterUpdate } from '@/utils/applyCharacterUpdate';
import { withCharacterLock, withOwnerLock } from '@/utils/keyedLock';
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
    this.charObj.notificationSettings = normalizeNotificationSettings(
      this.charObj.notificationSettings,
    );
    this.mm = {};
    this.isBot = isBot;
  }

  wasLvlUp = false;
  autoreg = false;
  towerID = '';
  forestID = '';
  isBot = false;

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
    await this.persistUpdate({ $set: { nickname: newNickname } });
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
  async updatePenalty(reason: string, minutes: number, session?: ClientSession) {
    await withCharacterLock(this.id, async () => {
      const penalty = this.buildPenalty(reason, minutes);
      await this.persistUpdate({ $set: { penalty } }, { session });
    });
  }

  /** Собирает обновлённый список активных штрафов для атомарного `$set` */
  buildPenalty(reason: string, minutes: number) {
    const date = new Date();
    date.setHours(date.getHours(), date.getMinutes() + minutes);

    const penalty = { reason, date };
    // Mongoose subdocuments содержат служебное поле `_id`, которое после
    // structuredClone превращается в обычный объект и ломает cast при сохранении.
    // Собираем только plain-поля, которые принимает схема.
    const existing = (this.charObj.penalty ?? []).map(
      ({ reason: entryReason, date: entryDate }) => ({
        reason: entryReason,
        date: new Date(entryDate),
      }),
    );
    const index = existing.findIndex((p) => p.reason === reason);

    if (index === -1) {
      existing.push(penalty);
    } else {
      existing[index] = penalty;
    }

    return existing.filter(({ date: penaltyDate }) => {
      return new Date(penaltyDate).valueOf() > Date.now();
    });
  }

  /**
   * @param {Clan} clan
   */
  async joinClan(clan, session?: ClientSession) {
    await this.persistUpdate({ $set: { clan: clan._id ?? clan.id } }, { session });
    this.charObj.clan = clan;
    return this;
  }

  async leaveClan() {
    await withCharacterLock(this.id, async () => {
      const penalty = this.buildPenalty('clan_leave', 5 * 24 * 60);
      await this.persistUpdate({
        $unset: { clan: '' },
        $set: { penalty },
      });
      this.charObj.clan = undefined;
    });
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
   * Фильтр оптимистичной блокировки изучения/повышения уровня:
   * ожидаемый предыдущий уровень (`null`/0 для первого уровня) + достаток бонусов.
   */
  private buildLearnFilter(field: string, lvl: number, bonusCost: number): QueryFilter<Char> {
    const filter: Record<string, unknown> = {
      [field]: lvl === 1 ? { $in: [null, 0] } : lvl - 1,
    };
    if (bonusCost > 0) {
      filter.bonus = { $gte: bonusCost };
    }
    return filter as QueryFilter<Char>;
  }

  /**
   * Функция получения новой магии
   * @param magicId идентификатор магии
   * @param lvl уровень проученной магии
   */
  async learnMagic(magicId: string, lvl: number, bonusCost = 0) {
    const updated = await this.persistUpdate(
      {
        $set: { [`magics.${magicId}`]: lvl },
        ...(bonusCost ? { $inc: { bonus: -bonusCost } } : {}),
      },
      { filter: this.buildLearnFilter(`magics.${magicId}`, lvl, bonusCost) },
    );
    if (!updated) {
      throw new ValidationError('Недостаточно очков бонусов');
    }
  }

  async setBranches(branches: BranchKey[]) {
    await this.persistUpdate({ $set: { branches } });
  }

  async resetMagics(refundBonus = 0) {
    const branches = this.branches.filter((branch) => !(branch in MAGIC_BRANCHES));
    await this.persistUpdate({
      $set: { magics: {}, branches },
      ...(refundBonus ? { $inc: { bonus: refundBonus } } : {}),
    });
  }

  /**
   * Получение нового умения
   * @param {string} skillId идентификатор умения
   * @param {number} lvl уровень проученного умения
   */
  async learnSkill(skillId: string, lvl: number, bonusCost = 0) {
    const updated = await this.persistUpdate(
      {
        $set: { [`skills.${skillId}`]: lvl },
        ...(bonusCost ? { $inc: { bonus: -bonusCost } } : {}),
      },
      { filter: this.buildLearnFilter(`skills.${skillId}`, lvl, bonusCost) },
    );
    if (!updated) {
      throw new ValidationError('Не хватает бонусов');
    }
  }

  async learnPassiveSkill(skillId: string, lvl: number, bonusCost = 0) {
    const updated = await this.persistUpdate(
      {
        $set: { [`passiveSkills.${skillId}`]: lvl },
        ...(bonusCost ? { $inc: { bonus: -bonusCost } } : {}),
      },
      { filter: this.buildLearnFilter(`passiveSkills.${skillId}`, lvl, bonusCost) },
    );
    if (!updated) {
      throw new ValidationError('Не хватает бонусов');
    }
  }

  async setNotificationSettings(settings: Partial<NonNullable<Char['notificationSettings']>>) {
    const fields: Record<string, boolean> = {};
    for (const [key, value] of Object.entries(settings)) {
      if (value !== undefined) {
        fields[`notificationSettings.${key}`] = value;
      }
    }

    if (!Object.keys(fields).length) {
      return;
    }

    await this.persistUpdate({ $set: fields } as UpdateQuery<Char>);
  }

  async setLastForest(date: Date | null, session?: ClientSession) {
    await this.persistUpdate({ $set: { lastForest: date } }, { session });
  }

  async persistUpdate(
    query: UpdateQuery<Char>,
    options: { filter?: QueryFilter<Char>; session?: ClientSession } = {},
  ): Promise<Char | null> {
    if (this.isBot) {
      applyCharacterUpdate(this.charObj, query, { skipRelations: true });
      return this.charObj;
    }

    try {
      const updated = options.filter
        ? await updateCharacterIf(this.id, options.filter, query, options.session)
        : await updateCharacter(this.id, query, options.session);
      if (!updated) {
        return null;
      }
      this.syncFromDocument(updated);
      return this.charObj;
    } catch (e) {
      console.error('Fail on CharSave:', e);
      throw e;
    }
  }

  private syncFromDocument(doc: unknown) {
    const source =
      typeof (doc as { toObject?: unknown })?.toObject === 'function'
        ? (
            doc as { toObject: (options: { minimize: boolean; depopulate: boolean }) => unknown }
          ).toObject({ minimize: false, depopulate: true })
        : doc;

    if (!source || typeof source !== 'object') {
      return;
    }

    const sourceObj = source as Record<string, unknown>;
    const char = this.charObj as unknown as Record<string, unknown>;
    const fields = [
      'nickname',
      'gold',
      'exp',
      'bonus',
      'free',
      'statistics',
      'psr',
      'harks',
      'magics',
      'branches',
      'skills',
      'passiveSkills',
      'lastFight',
      'lastTower',
      'lastForest',
      'towerAvailable',
      'notificationSettings',
      'contracts',
      'contractsGeneratedAt',
      'unlockedTitles',
      'claimedAchievements',
    ];

    for (const key of fields) {
      if (!(key in sourceObj)) {
        continue;
      }
      const value = cloneValue(sourceObj[key]);
      char[key] = key === 'notificationSettings' ? normalizeNotificationSettings(value) : value;
    }

    if ('penalty' in sourceObj) {
      const rawPenalty = sourceObj.penalty;
      this.charObj.penalty = Array.isArray(rawPenalty)
        ? rawPenalty
            .filter(
              (entry): entry is { reason: string; date: Date | string } =>
                entry !== null && typeof entry === 'object',
            )
            .map(({ reason, date }) => ({
              reason,
              date: date instanceof Date ? new Date(date) : new Date(date),
            }))
        : [];
    }

    if ('activeTitle' in sourceObj) {
      this.charObj.activeTitle = (sourceObj.activeTitle as string | null | undefined) ?? undefined;
    }

    if ('vigor' in sourceObj) {
      const vigor = sourceObj.vigor as
        | { energy?: number; lastResetDate?: Date | string }
        | null
        | undefined;
      if (vigor) {
        this.charObj.vigor = {
          ...(vigor as Char['vigor']),
          lastResetDate: vigor.lastResetDate ? new Date(vigor.lastResetDate) : new Date(),
        };
      } else {
        this.charObj.vigor = vigor as unknown as Char['vigor'];
      }
    }

    if ('components' in sourceObj) {
      const rawComponents = sourceObj.components;
      const entries: Array<[string, number]> = [];

      if (rawComponents instanceof Map) {
        for (const [key, value] of rawComponents.entries()) {
          if (typeof key === 'string' && !key.startsWith('$')) {
            entries.push([key, value as number]);
          }
        }
      } else if (
        rawComponents &&
        typeof rawComponents === 'object' &&
        typeof (rawComponents as Map<string, number>).entries === 'function'
      ) {
        for (const [key, value] of (rawComponents as Map<string, number>).entries()) {
          if (typeof key === 'string' && !key.startsWith('$')) {
            entries.push([key, value as number]);
          }
        }
      } else if (rawComponents && typeof rawComponents === 'object') {
        for (const [key, value] of Object.entries(rawComponents)) {
          if (!key.startsWith('$')) {
            entries.push([key, value as number]);
          }
        }
      }

      const currentComponents = this.charObj.components as unknown as {
        clear?: () => void;
        set?: (key: string, value: number) => void;
      };
      if (
        typeof currentComponents?.clear === 'function' &&
        typeof currentComponents?.set === 'function'
      ) {
        currentComponents.clear();
        for (const [key, value] of entries) {
          currentComponents.set(key, value);
        }
      } else {
        this.charObj.components = new Map(entries) as unknown as Char['components'];
      }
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

function cloneValue<T>(value: T): T {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  try {
    return structuredClone(value);
  } catch {
    return value;
  }
}

function normalizeNotificationSettings(
  settings: unknown,
): NonNullable<Char['notificationSettings']> {
  const normalized: Record<string, unknown> = { ...DEFAULT_NOTIFICATION_SETTINGS };
  if (settings && typeof settings === 'object') {
    for (const [key, value] of Object.entries(settings)) {
      if (value !== undefined) {
        normalized[key] = value;
      }
    }
  }
  return normalized as NonNullable<Char['notificationSettings']>;
}
