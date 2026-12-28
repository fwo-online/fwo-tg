import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { EffectType } from '@fwo/shared';
import type GameService from '@/arena/GameService';
import TestUtils from '@/utils/testUtils';
import { isSuccessResult } from '../Constuructors/utils';
import { attack } from '../actions/attack';
import { fireArrow } from './fireArrow';

// npm t server/arena/skills/fireArrow.test.ts

describe('fireArrow', () => {
  let game: GameService;

  beforeEach(async () => {
    game = await TestUtils.createGame([
      { weapon: { type: 'range' }, skills: { fireArrow: 1 } },
      {},
    ]);

    TestUtils.mockRandom();
    fireArrow.chance[0] = 100;
  });

  afterEach(() => {
    TestUtils.restoreRandom();
  });

  it('should buff next ranged attack with fire and apply burning DoT effect', () => {
    const [p1, p2] = game.players.players;
    p1.stats.set('en', 50);
    p2.stats.set('hp', 100);

    const initialHp = p2.stats.val('hp');
    fireArrow.cast(p1, p1, game, { proc: 1 });
    expect(p1.affects.getEffectsByAction('fireArrow')).toHaveLength(1);

    attack.cast(p1, p2, game, { proc: 1 });

    expect(p1.affects.getEffectsByAction('fireArrow')).toHaveLength(0);
    expect(p2.stats.val('hp')).toBeLessThan(initialHp);
    const attackResult = game
      .getRoundResults()
      .filter(isSuccessResult)
      .find((result) => result.actionType === 'phys');
    expect(attackResult?.effectParts?.[EffectType.Fire]).toBe(10);
    const effects = p2.affects.getEffectsByAction('burning');
    expect(effects.length).toBeGreaterThanOrEqual(1);
    expect(TestUtils.normalizeRoundHistory(game.getRoundResults())).toMatchSnapshot();
  });

  for (const [level, expectedFire] of [
    [2, 15],
    [3, 20],
  ] as const) {
    it(`should add +${expectedFire} fire damage at skill level ${level}`, () => {
      const [p1, p2] = game.players.players;
      p1.stats.set('en', 50);
      p2.stats.set('hp', 100);
      p1.skills.fireArrow = level;
      fireArrow.chance[level - 1] = 100;

      fireArrow.cast(p1, p1, game, { proc: 1 });
      attack.cast(p1, p2, game, { proc: 1 });

      const attackResult = game
        .getRoundResults()
        .filter(isSuccessResult)
        .find((result) => result.actionType === 'phys');
      expect(attackResult?.effectParts?.[EffectType.Fire]).toBe(expectedFire);
    });
  }
});
