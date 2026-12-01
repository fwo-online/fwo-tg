import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { CharacterClass } from '@fwo/shared';
import arena from '@/arena';
import type GameService from '@/arena/GameService';
import TestUtils from '@/utils/testUtils';
import { protect } from './protect';

// npm t server/arena/actions/protect.test.ts

describe('protect', () => {
  let game: GameService;

  beforeEach(async () => {
    game = await TestUtils.createGame([{}, { prof: CharacterClass.Warrior, weapon: {} }]);
    TestUtils.mockRandom();
  });

  afterEach(() => {
    TestUtils.restoreRandom();
  });

  it('should protect player', () => {
    game.players.players[0].proc = 1;
    game.players.players[1].proc = 1;

    protect.cast(game.players.players[0], game.players.players[0], game);
    arena.actions.attack.cast(game.players.players[1], game.players.players[0], game);

    expect(TestUtils.normalizeRoundHistory(game.getRoundResults())).toMatchSnapshot();
  });

  it('should not get exp if protect enemy', () => {
    game.players.players[0].proc = 1;
    game.players.players[1].proc = 1;

    protect.cast(game.players.players[0], game.players.players[0], game);
    protect.cast(game.players.players[1], game.players.players[0], game);
    arena.actions.attack.cast(game.players.players[1], game.players.players[0], game);

    expect(TestUtils.normalizeRoundHistory(game.getRoundResults())).toMatchSnapshot();
  });

  it('rolls once and wears duplicate protectors once when unblocked', async () => {
    game = await TestUtils.createGame([
      { weapon: {} },
      { weapon: {} },
      { weapon: { type: 'chop' } },
    ]);
    const [target, firstProtector, attacker] = game.players.players;
    for (const player of game.players.players) {
      player.proc = 1;
      player.stats.set('hp', 100);
    }
    target.stats.set('phys.defence', 10);
    firstProtector.stats.set('phys.defence', 10);
    attacker.stats.set('phys.defence', 10);

    protect.cast(firstProtector, target, game);
    protect.cast(attacker, target, game);
    const protections = target.affects.getEffectsByAction('protect');
    expect(protections.map(({ value }) => value)).toEqual([10, 10]);

    const protectChance = spyOn(protect, 'getProtectChance').mockReturnValue(1);
    try {
      arena.actions.attack.cast(attacker, target, game);

      expect(protectChance).toHaveBeenCalledTimes(1);
      expect(protections.map(({ value }) => value)).toEqual([0.1, 0.1]);
      expect(target.stats.val('hp')).toBeLessThan(100);
    } finally {
      protectChance.mockRestore();
    }
  });
});
