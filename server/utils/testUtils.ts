import { spyOn } from 'bun:test';
import { CharacterClass, ForestState, type Item, ItemWear, itemSchema } from '@fwo/shared';
import type { AnyKeys } from 'mongoose';
import { parse } from 'valibot';
import arena from '@/arena';
import { CharacterService } from '@/arena/CharacterService';
import { BaseActionStatus } from '@/arena/Constuructors/BaseAction';
import { ForestService } from '@/arena/ForestService/ForestService';
import GameService from '@/arena/GameService';
import type { HistoryItem } from '@/arena/HistoryService';
import { formatMessage } from '@/arena/LogService/utils';
import MiscService from '@/arena/MiscService';
import { Player } from '@/arena/PlayersService';
import { type Prof, profsData } from '@/data/profs';
import { type Char, CharModel } from '@/models/character';
import { type Clan, ClanModel } from '@/models/clan';
import { ForestModel } from '@/models/forest';
import { ItemModel } from '@/models/item';
import { applyCharacterUpdate } from '@/utils/applyCharacterUpdate';

function getPathValue(obj: unknown, path: string): unknown {
  let current = obj;

  for (const segment of path.split('.')) {
    if (current == null) {
      return undefined;
    }

    if (current instanceof Map) {
      current = current.get(segment);
      continue;
    }

    if (typeof current === 'object') {
      const record = current as Record<string, unknown>;
      if (Array.isArray(current) && /^\d+$/.test(segment)) {
        current = current[Number(segment)];
      } else if (
        typeof (record as { get?: unknown }).get === 'function' &&
        typeof (record as { has?: unknown }).has === 'function'
      ) {
        current = (record as unknown as Map<string, unknown>).get(segment);
      } else {
        current = record[segment];
      }
    } else {
      return undefined;
    }
  }

  return current;
}

function filterValuesEqual(a: unknown, b: unknown): boolean {
  if (a === b) {
    return true;
  }
  if (a == null || b == null) {
    return false;
  }
  if (a instanceof Date || b instanceof Date) {
    const aTime = a instanceof Date ? a.getTime() : Number(a);
    const bTime = b instanceof Date ? b.getTime() : Number(b);
    return !Number.isNaN(aTime) && aTime === bTime;
  }
  if (typeof a === 'object' || typeof b === 'object') {
    const aObj = a as Record<string, unknown> & {
      toString?: () => string;
      equals?: (value: unknown) => boolean;
    };
    const bObj = b as Record<string, unknown> & {
      toString?: () => string;
      equals?: (value: unknown) => boolean;
    };

    if (typeof aObj.equals === 'function') {
      try {
        if (aObj.equals(b)) return true;
      } catch {
        // ignore incompatible equals implementations
      }
    }
    if (typeof bObj.equals === 'function') {
      try {
        if (bObj.equals(a)) return true;
      } catch {
        // ignore incompatible equals implementations
      }
    }

    const aHasCustomToString =
      typeof aObj.toString === 'function' && aObj.toString !== Object.prototype.toString;
    const bHasCustomToString =
      typeof bObj.toString === 'function' && bObj.toString !== Object.prototype.toString;
    if (aHasCustomToString && bHasCustomToString) {
      return String(a) === String(b);
    }

    const aId = aObj._id ?? aObj.id;
    const bId = bObj._id ?? bObj.id;
    if (aId != null && bId != null) {
      return filterValuesEqual(aId, bId);
    }

    try {
      return JSON.stringify(a) === JSON.stringify(b);
    } catch {
      return false;
    }
  }

  return false;
}

function toComparable(value: unknown): number | null {
  if (value instanceof Date) {
    return value.getTime();
  }
  if (typeof value === 'number') {
    return Number.isNaN(value) ? null : value;
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const num = Number(value);
    return Number.isNaN(num) ? null : num;
  }
  return null;
}

function isOperatorCondition(condition: unknown): condition is Record<string, unknown> {
  if (
    condition === null ||
    typeof condition !== 'object' ||
    Array.isArray(condition) ||
    condition instanceof Date ||
    condition instanceof Map
  ) {
    return false;
  }

  const keys = Object.keys(condition);
  return keys.length > 0 && keys.every((key) => key.startsWith('$'));
}

function matchesCondition(value: unknown, condition: unknown): boolean {
  if (isOperatorCondition(condition)) {
    return Object.entries(condition).every(([operator, expected]) =>
      matchesOperator(value, operator, expected),
    );
  }

  if (Array.isArray(value) && !Array.isArray(condition)) {
    return value.some((item) => filterValuesEqual(item, condition));
  }

  return filterValuesEqual(value, condition);
}

function matchesOperator(value: unknown, operator: string, expected: unknown): boolean {
  switch (operator) {
    case '$gte':
    case '$gt':
    case '$lte':
    case '$lt': {
      const actual = toComparable(value);
      const target = toComparable(expected);
      if (actual === null || target === null) {
        return false;
      }
      if (operator === '$gte') return actual >= target;
      if (operator === '$gt') return actual > target;
      if (operator === '$lte') return actual <= target;
      return actual < target;
    }
    case '$ne': {
      if (Array.isArray(value)) {
        return !value.some((item) => filterValuesEqual(item, expected));
      }
      return !filterValuesEqual(value, expected);
    }
    case '$eq':
      return matchesCondition(value, expected);
    case '$in': {
      if (!Array.isArray(expected)) {
        return false;
      }
      // В MongoDB `null` в `$in`/равенстве матчит также отсутствующее поле.
      const matches = (item: unknown) =>
        expected.some(
          (candidate) => filterValuesEqual(item, candidate) || (item == null && candidate === null),
        );
      if (Array.isArray(value)) {
        return value.some(matches);
      }
      return matches(value);
    }
    case '$nin': {
      if (!Array.isArray(expected)) {
        return false;
      }
      if (Array.isArray(value)) {
        return !value.some((item) =>
          expected.some((candidate) => filterValuesEqual(item, candidate)),
        );
      }
      return !expected.some((candidate) => filterValuesEqual(value, candidate));
    }
    case '$exists':
      return expected
        ? value !== undefined && value !== null
        : value === undefined || value === null;
    default:
      return false;
  }
}

function matchesFilter(charObj: Char, filter: unknown): boolean {
  if (!filter || typeof filter !== 'object') {
    return true;
  }

  return Object.entries(filter as Record<string, unknown>).every(([path, condition]) =>
    matchesCondition(getPathValue(charObj, path), condition),
  );
}

export default class TestUtils {
  static charCount = 0;
  static itemCount = 0;
  static clanCount = 0;

  static resetCount() {
    TestUtils.charCount = 0;
    TestUtils.itemCount = 0;
    TestUtils.clanCount = 0;
  }

  static async createCharacter(params?: Partial<Char & { weapon?: Partial<Item> }>) {
    const prof: Prof = params?.prof ?? CharacterClass.Warrior;
    const char = new CharModel({
      owner: MiscService.randInt(1_000_000, 9_999_999).toString(),
      nickname: `Игрок ${++TestUtils.charCount}`,
      sex: 'm',
      prof,
      harks: profsData[prof].hark,
      magics: profsData[prof].mag,
      ...params,
    });

    if (params?.weapon) {
      const item = await TestUtils.getWeapon(params?.weapon);

      char.items.push(item);
      char.equipment.set(ItemWear.MainHand, item);
    }

    arena.characters[char.id] = new CharacterService(char);
    TestUtils.mockPersistence(arena.characters[char.id]);

    return char;
  }

  static mockPersistence(character: CharacterService) {
    return spyOn(character, 'persistUpdate').mockImplementation(
      async (query: any, options?: any) => {
        if (options?.filter && !matchesFilter(character.charObj, options.filter)) {
          return null;
        }
        applyCharacterUpdate(character.charObj, query, { skipRelations: true });
        return character.charObj;
      },
    );
  }

  static async getCharacter(id: string) {
    const charatcter = await CharModel.findById(id);
    return charatcter?.toObject();
  }

  static resetCharacterCache() {
    arena.characters = {};
  }

  static async createClan(owner: Char, params?: AnyKeys<Clan>) {
    const players = params?.players?.concat([owner]) ?? [owner];
    const clan = await new ClanModel({
      owner,
      name: `Клан ${++TestUtils.clanCount}`,
      ...params,
      players,
    });

    arena.clans.set(clan.id, clan);
    players.forEach((player: Char) => {
      player.clan = clan;
    });

    return clan;
  }

  static async createGame(params: Partial<Char & { weapon?: { type?: string } }>[]) {
    const players = await Promise.all(params.map((params) => TestUtils.createCharacter(params)));

    return new GameService(players.map(({ id }) => id));
  }

  static async getClan(id: string) {
    const clan = await ClanModel.findById(id)
      .populate('owner')
      .populate('players')
      .populate('requests');
    return clan?.toObject();
  }

  static async getClans() {
    const clans = await ClanModel.find();
    return clans.map((clan) => clan.toObject());
  }

  static async generateItems() {
    arena;
  }

  static async createItem(item: DeepPartial<Item>) {
    const createdItem = new ItemModel(
      parse(itemSchema, {
        code: `code_${++TestUtils.itemCount}`,
        info: { name: `Оружие`, case: `Оружием` },
        class: [
          CharacterClass.Archer,
          CharacterClass.Mage,
          CharacterClass.Priest,
          CharacterClass.Warrior,
        ],
        price: 1000,
        wear: 'body',
        tier: 0,
        ...item,
      }),
    );

    arena.items[createdItem.code] = createdItem;
    return createdItem;
  }

  static async getWeapon(weapon: Partial<Item>) {
    return this.createItem({
      info: { name: 'Оружие', case: 'Оружием' },
      type: weapon.type || 'chop',
      wear: ItemWear.MainHand,
      hit: { physical: { min: 1, max: 12 } },
      ...weapon,
    });
  }

  static getBaseStatus(): BaseActionStatus {
    return new BaseActionStatus();
  }

  static normalizeRoundHistory(history: HistoryItem[]) {
    return history
      .map((item) => {
        return formatMessage(item);
      })
      .join('\n');
  }

  static mockRandom(value = 0.5) {
    spyOn(global.Math, 'random').mockReturnValue(value);
  }

  static restoreRandom() {
    spyOn(global.Math, 'random').mockRestore();
  }

  static async createForest(charParams?: Partial<Char & { weapon?: { type?: string } }>) {
    const char = await TestUtils.createCharacter(charParams);
    const character = arena.characters[char.id];

    const forest = new ForestModel({
      player: char.id,
      state: ForestState.Waiting,
      startedAt: new Date(),
    });

    const forestService = new ForestService(char.id);
    forestService.forest = forest;
    forestService.character = character;
    forestService.player = new Player(character);

    // Mock save method to avoid database calls
    spyOn(forest, 'save').mockImplementation(() => Promise.resolve(forest));

    arena.forests[forest.id] = forestService;
    character.forestID = forest.id;

    return { char, character, forest, forestService };
  }

  static cleanupForests() {
    for (const id of Object.keys(arena.forests)) {
      delete arena.forests[id];
    }
  }
}
