import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { EffectType } from '@fwo/shared';
import type GameService from '@/arena/GameService';
import TestUtils from '@/utils/testUtils';
import { attack } from '../actions/attack';
import { isSuccessResult } from '../Constuructors/utils';
import { piercingShot } from './piercingShot';

// npm t server/arena/skills/piercingShot.test.ts

describe('piercingShot', () => {
  let game: GameService;

  beforeEach(async () => {
    game = await TestUtils.createGame([
      { weapon: { type: 'range' }, skills: { piercingShot: 1 } },
      {},
    ]);

    TestUtils.mockRandom();
    piercingShot.chance[0] = 100;
  });

  afterEach(() => {
    TestUtils.restoreRandom();
  });

  it('should buff next ranged attack and penetrate armor', () => {
    const [p1, p2] = game.players.players;
    p1.stats.set('en', 50);
    p2.stats.set('phys.defence', 100);

    const initialHp = p2.stats.val('hp');
    piercingShot.cast(p1, p1, game, { proc: 1 });
    attack.cast(p1, p2, game, { proc: 1 });

    expect(p2.stats.val('hp')).toBeLessThan(initialHp);
    expect(p2.stats.val('phys.defence')).toBe(70);
    const attackResult = game
      .getRoundResults()
      .filter(isSuccessResult)
      .find((result) => result.actionType === 'phys');
    expect(Object.keys(attackResult?.effectParts ?? {})).toEqual([EffectType.Physical]);
    expect(TestUtils.normalizeRoundHistory(game.getRoundResults())).toMatchSnapshot();
  });

  it('should not add extra damage compared to a regular attack', async () => {
    const plainGame = await TestUtils.createGame([
      { weapon: { type: 'range' } },
      {},
    ]);
    const [plainP1, plainP2] = plainGame.players.players;
    plainP1.stats.set('en', 50);
    plainP2.stats.set('hp', 100);
    plainP2.stats.set('phys.defence', 100);

    const plainHp = plainP2.stats.val('hp');
    attack.cast(plainP1, plainP2, plainGame, { proc: 1 });
    const plainDamage = plainHp - plainP2.stats.val('hp');

    const [p1, p2] = game.players.players;
    p1.stats.set('en', 50);
    p2.stats.set('hp', 100);
    p2.stats.set('phys.defence', 100);

    const initialHp = p2.stats.val('hp');
    piercingShot.cast(p1, p1, game, { proc: 1 });
    attack.cast(p1, p2, game, { proc: 1 });
    const piercingDamage = initialHp - p2.stats.val('hp');

    expect(plainDamage).toBeGreaterThan(0);
    expect(piercingDamage).toBe(plainDamage);
  });

  it('should break shieldBlock on target when piercing shot attacks', () => {
    const [p1, p2] = game.players.players;
    p1.stats.set('en', 50);

    p2.affects.addEffect({
      action: 'shieldBlock',
      initiator: p2,
      value: 100,
    });
    expect(p2.affects.getEffectsByAction('shieldBlock').length).toBe(1);

    piercingShot.cast(p1, p1, game, { proc: 1 });
    attack.cast(p1, p2, game, { proc: 1 });

    expect(p2.affects.getEffectsByAction('shieldBlock').length).toBe(0);
  });
});
