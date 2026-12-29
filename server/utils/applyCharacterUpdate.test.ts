import { describe, expect, it } from 'bun:test';
import type { UpdateQuery } from 'mongoose';
import type { Char } from '@/models/character';
import { applyCharacterUpdate } from './applyCharacterUpdate';

function makeChar(overrides: Record<string, unknown> = {}) {
  const components = new Map<string, number>([
    ['wood', 5],
    ['stone', 1],
  ]);

  return {
    nickname: 'Old',
    gold: 100,
    bonus: 10,
    statistics: { games: 0, wins: 0 },
    contracts: [{ progress: 0, claimed: false }],
    magics: {},
    branches: [],
    unlockedTitles: ['starter'],
    penalty: [],
    components,
    items: ['sword'],
    equipment: new Map<string, string>(),
    clan: { id: 'clan-1' },
    ...overrides,
  } as unknown as Char & { components: Map<string, number> };
}

describe('applyCharacterUpdate', () => {
  it('applies $inc to components map and dotted plain objects', () => {
    const char = makeChar();

    applyCharacterUpdate(char, {
      $inc: {
        'components.wood': 3,
        'components.iron': 2,
        'statistics.games': 1,
        gold: -20,
      },
    });

    expect(char.components.get('wood')).toBe(8);
    expect(char.components.get('iron')).toBe(2);
    expect((char.statistics as { games: number }).games).toBe(1);
    expect(char.gold).toBe(80);
  });

  it('applies $set to dotted contract subdocuments and creates missing objects', () => {
    const char = makeChar();

    applyCharacterUpdate(char, {
      $set: {
        'contracts.0.progress': 5,
        'contracts.0.claimed': true,
        'magics.fireball': 2,
        'skills.slash': 1,
        nickname: 'New',
      },
    });

    expect(char.contracts[0]).toMatchObject({ progress: 5, claimed: true });
    expect(char.magics).toEqual({ fireball: 2 });
    expect((char as unknown as { skills: Record<string, number> }).skills).toEqual({ slash: 1 });
    expect(char.nickname).toBe('New');
  });

  it('applies non-$ keys as $set', () => {
    const char = makeChar();

    applyCharacterUpdate(char, { nickname: 'Direct' } as unknown as UpdateQuery<Char>);

    expect(char.nickname).toBe('Direct');
  });

  it('applies $unset to top-level, Map and nested fields', () => {
    const char = makeChar();

    applyCharacterUpdate(char, {
      $unset: {
        nickname: '',
        'components.wood': '',
        'statistics.games': '',
        'contracts.0.claimed': '',
      },
    });

    expect(char.nickname).toBeUndefined();
    expect(char.components.has('wood')).toBe(false);
    expect(char.components.get('stone')).toBe(1);
    expect('games' in char.statistics).toBe(false);
    expect('claimed' in char.contracts[0]).toBe(false);
  });

  it('supports $push with raw values and $each', () => {
    const char = makeChar();

    applyCharacterUpdate(char, {
      $push: {
        unlockedTitles: 'one',
      },
    });
    applyCharacterUpdate(char, {
      $push: {
        unlockedTitles: { $each: ['two', 'three'] },
      },
    });

    expect(char.unlockedTitles).toEqual(['starter', 'one', 'two', 'three']);
  });

  it('supports $pull with raw values and $in', () => {
    const char = makeChar({ unlockedTitles: ['a', 'b', 'c', 'd'] });

    applyCharacterUpdate(char, {
      $pull: {
        unlockedTitles: 'b',
      },
    });
    expect(char.unlockedTitles).toEqual(['a', 'c', 'd']);

    applyCharacterUpdate(char, {
      $pull: {
        unlockedTitles: { $in: ['a', 'd', 'missing'] },
      },
    });
    expect(char.unlockedTitles).toEqual(['c']);
  });

  it('supports $addToSet with raw values and $each, deduplicating by value/toString', () => {
    const char = makeChar({ unlockedTitles: ['starter'] });

    applyCharacterUpdate(char, {
      $addToSet: {
        unlockedTitles: 'starter',
      },
    });
    expect(char.unlockedTitles).toEqual(['starter']);

    applyCharacterUpdate(char, {
      $addToSet: {
        unlockedTitles: { $each: ['starter', 'second', 'second'] },
      },
    });
    expect(char.unlockedTitles).toEqual(['starter', 'second']);

    const idLike = { toString: () => 'second' };
    applyCharacterUpdate(char, {
      $addToSet: {
        unlockedTitles: idLike as unknown as string,
      },
    });
    expect(char.unlockedTitles).toEqual(['starter', 'second']);
  });

  it('skips relation paths for all operators when skipRelations is enabled', () => {
    const char = makeChar();
    const originalClan = char.clan;

    applyCharacterUpdate(
      char,
      {
        $set: {
          nickname: 'New',
          items: ['axe'],
          'equipment.MainHand': 'bad',
          clan: 'bad',
        },
        $unset: {
          items: '',
          'clan.id': '',
        },
        $inc: {
          'items.0': 5,
          'components.wood': 2,
        },
        $push: {
          items: 'extra',
          unlockedTitles: 'title',
        },
        $pull: {
          items: { $in: ['sword'] },
        },
        $addToSet: {
          equipment: 'bad',
          unlockedTitles: 'title',
        },
      } as unknown as UpdateQuery<Char>,
      { skipRelations: true },
    );

    expect(char.nickname).toBe('New');
    expect(char.items as unknown[]).toEqual(['sword']);
    expect(char.equipment.size).toBe(0);
    expect(char.clan).toBe(originalClan);
    expect(char.components.get('wood')).toBe(7);
    expect(char.unlockedTitles).toEqual(['starter', 'title']);
  });

  it('throws on unknown update operator', () => {
    const char = makeChar();

    expect(() => {
      applyCharacterUpdate(char, { $rename: { nickname: 'name' } } as unknown as UpdateQuery<Char>);
    }).toThrow('Unknown update operator');
  });
});
