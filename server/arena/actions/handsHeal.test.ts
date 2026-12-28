import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { CharacterClass } from '@fwo/shared';
import type GameService from '@/arena/GameService';
import TestUtils from '@/utils/testUtils';
import { attack } from './attack';
import handsHeal from './handsHeal';

// npm t server/arena/actions/handsHeal.test.ts

describe('handsHeal', () => {
  let game: GameService;

  beforeEach(async () => {
    game = await TestUtils.createGame([
      { prof: CharacterClass.Warrior, weapon: {} },
      { prof: CharacterClass.Archer },
    ]);
    TestUtils.mockRandom();
  });

  afterEach(() => {
    TestUtils.restoreRandom();
  });

  it('should heal', () => {
    game.players.players[0].stats.set('hp', 1);

    handsHeal.cast(game.players.players[0], game.players.players[0], game, { proc: 1 });

    expect(TestUtils.normalizeRoundHistory(game.getRoundResults())).toMatchSnapshot();
  });

  it('should not heal more than max hp', () => {
    const HP = game.players.players[0].stats.val('hp');

    handsHeal.cast(game.players.players[0], game.players.players[0], game, { proc: 1 });

    expect(game.players.players[0].stats.val('hp')).toBe(HP);
  });

  it('should not get exp if players are not allies', () => {
    game.players.players[0].stats.set('hp', 1);

    handsHeal.cast(game.players.players[1], game.players.players[0], game, { proc: 1 });

    expect(TestUtils.normalizeRoundHistory(game.getRoundResults())).toMatchSnapshot();
  });

  it('should be stopped by attack', () => {
    attack.cast(game.players.players[0], game.players.players[1], game, { proc: 1 });
    handsHeal.cast(game.players.players[1], game.players.players[1], game, { proc: 1 });

    expect(TestUtils.normalizeRoundHistory(game.getRoundResults())).toMatchSnapshot();
  });

  it('should heal 0 if target has more than 100% HP', async () => {
    const HP = game.players.players[0].stats.val('hp') + 1;
    game.players.players[0].stats.set('hp', HP);

    handsHeal.cast(game.players.players[0], game.players.players[0], game, { proc: 1 });

    expect(game.players.players[0].stats.val('hp')).toBe(HP);
  });

  it('should not be stopped when attack misses', () => {
    const [attacker, target] = game.players.players;
    target.stats.set('hp', 1);

    // 0.01 -> 1d100 = 2 <= 5% (triggers fatesMiss)
    TestUtils.mockRandom(0.01);
    attack.cast(attacker, target, game, { proc: 1 });

    expect(target.affects.getEffectsByAction('attack')).toHaveLength(0);

    TestUtils.mockRandom(0.5);
    handsHeal.cast(target, target, game, { proc: 1 });

    expect(target.stats.val('hp')).toBeGreaterThan(1);
  });

  it('should still be stopped when attack lands with 0 damage', () => {
    const [attacker, target] = game.players.players;
    target.stats.set('hp', 1);
    target.stats.set('resists.physical', 0);

    attack.cast(attacker, target, game, { proc: 1 });

    expect(target.affects.getEffectsByAction('attack')).toHaveLength(1);

    handsHeal.cast(target, target, game, { proc: 1 });

    expect(target.stats.val('hp')).toBe(1);
  });
});
