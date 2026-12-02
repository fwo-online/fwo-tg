import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type GameService from '@/arena/GameService';
import TestUtils from '@/utils/testUtils';
import { staticProtect } from './staticProtect';

// npm t server/arena/passiveSkills/staticProtect.test.ts

describe('staticProtect', () => {
  let game: GameService;

  beforeEach(async () => {
    game = await TestUtils.createGame([{ weapon: {} }, { passiveSkills: { staticProtect: 1 } }]);

    TestUtils.mockRandom();
  });

  afterEach(() => {
    TestUtils.restoreRandom();
  });

  it('should passively block if target has a lot of pdef', () => {
    game.players.players[0].stats.set('phys.attack', 0);
    game.players.players[1].stats.set('static.defence', 50);

    const ctx = staticProtect.createContext(
      game.players.players[1],
      game.players.players[0],
      game,
      {
        proc: 1,
      },
    );

    game.players.players[0].stats.set('phys.attack', 10);
    expect(staticProtect.getChance(ctx)).toBe(67);
    expect(staticProtect.canTrigger(ctx)).toBe(true);

    game.players.players[0].stats.set('phys.attack', 25);
    expect(staticProtect.canTrigger(ctx)).toBe(false);
    expect(staticProtect.getChance(ctx)).toBe(37);

    game.players.players[0].stats.set('phys.attack', 50);
    expect(staticProtect.canTrigger(ctx)).toBe(false);
    expect(staticProtect.getChance(ctx)).toBe(14);

    game.players.players[0].stats.set('phys.attack', 100);
    expect(staticProtect.canTrigger(ctx)).toBe(false);
    expect(staticProtect.getChance(ctx)).toBe(2);
  });
});
