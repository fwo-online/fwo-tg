import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { CharacterClass } from '@fwo/shared';
import type GameService from '@/arena/GameService';
import TestUtils from '@/utils/testUtils';
import { attack } from '../actions/attack';
import fireBall from './fireBall';
import { silence } from './silence';

// npm t server/arena/magics/silence.test.ts

describe('silence', () => {
  let game: GameService;

  beforeEach(async () => {
    game = await TestUtils.createGame([
      { prof: CharacterClass.Mage, magics: { silence: 3, fireBall: 3 } },
      { prof: CharacterClass.Mage, magics: { fireBall: 3 } },
      { prof: CharacterClass.Warrior, weapon: { type: 'chop' } },
    ]);

    TestUtils.mockRandom();
  });

  afterEach(() => {
    TestUtils.restoreRandom();
  });

  it('should block magic cast of silenced player', () => {
    const [caster, victim] = game.players.players;
    caster.proc = 1;
    caster.stats.set('mp', 99);
    caster.stats.set('magic.attack', 100);
    victim.proc = 1;
    victim.stats.set('mp', 99);
    victim.stats.set('magic.attack', 100);

    silence.cast(caster, victim, game);
    const hpBefore = caster.stats.val('hp');

    fireBall.cast(victim, caster, game);

    expect(caster.stats.val('hp')).toBe(hpBefore);
    expect(TestUtils.normalizeRoundHistory(game.getRoundResults())).toMatchSnapshot();
  });

  it('should not block physical attack of silenced player', () => {
    const [caster, victim, warrior] = game.players.players;
    caster.proc = 1;
    caster.stats.set('mp', 99);
    caster.stats.set('magic.attack', 100);
    warrior.proc = 1;

    silence.cast(caster, warrior, game);
    const hpBefore = victim.stats.val('hp');

    attack.cast(warrior, victim, game);

    expect(victim.stats.val('hp')).toBeLessThan(hpBefore);
    expect(TestUtils.normalizeRoundHistory(game.getRoundResults())).toMatchSnapshot();
  });
});
