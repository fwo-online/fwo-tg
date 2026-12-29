import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { attack } from '@/arena/actions';
import { isSuccessDamageResult, isSuccessResult } from '@/arena/Constuructors/utils';
import type GameService from '@/arena/GameService';
import TestUtils from '@/utils/testUtils';
import { sweepingBlow } from './sweepingBlow';

// npm t server/arena/passiveSkills/sweepingBlow.test.ts

describe('sweepingBlow', () => {
  let game: GameService;

  beforeEach(async () => {
    game = await TestUtils.createGame([
      { passiveSkills: { sweepingBlow: 3 }, weapon: { type: 'cut' } },
      { weapon: {} },
      { weapon: {} },
    ]);

    TestUtils.mockRandom(0.4);
  });

  afterEach(() => {
    TestUtils.restoreRandom();
  });

  it('should passively hit random enemy', () => {
    const [attacker] = game.players.players;
    attacker.stats.set('hp', 1);

    attack.cast(attacker, game.players.players[1], game, { proc: 1 });

    expect(TestUtils.normalizeRoundHistory(game.getRoundResults())).toMatchSnapshot();
    expect(attacker.stats.val('exp')).toMatchSnapshot();
  });

  it('should count secondary damage as physical damage in performance stats', () => {
    const [attacker, target] = game.players.players;
    attacker.stats.set('hp', 1);

    attack.cast(attacker, target, game, { proc: 1 });

    const attackResult = game.getRoundResults().find(isSuccessResult);
    if (!attackResult) {
      throw new Error('attack result not found');
    }

    const sweepingBlowResult = attackResult.affects?.find(
      (affect) => affect.action === sweepingBlow.displayName,
    );
    if (!sweepingBlowResult) {
      throw new Error('sweepingBlow result not found');
    }

    expect(sweepingBlowResult).toMatchObject({ effectType: 'physical' });
    expect(isSuccessDamageResult(sweepingBlowResult)).toBe(true);

    const damageResults = [attackResult, sweepingBlowResult].filter(isSuccessDamageResult);
    expect(damageResults).toHaveLength(2);
    expect(game.history.getPlayersPerformance()[attacker.id].damage).toBeCloseTo(
      damageResults.reduce((sum, result) => sum + result.effect, 0),
    );
  });
});
