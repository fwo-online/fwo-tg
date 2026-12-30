import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { CharacterClass, EffectType } from '@fwo/shared';
import type GameService from '@/arena/GameService';
import TestUtils from '@/utils/testUtils';
import holySpark from './holySpark';

describe('holySpark', () => {
  let game: GameService;

  beforeEach(async () => {
    game = await TestUtils.createGame([
      { prof: CharacterClass.Priest, magics: { holySpark: 1 } },
      { prof: CharacterClass.Warrior },
    ]);
    TestUtils.mockRandom(0.5);
  });

  afterEach(() => {
    TestUtils.restoreRandom();
  });

  it('deals clear damage, spends 2 MP and writes battle log', () => {
    const [caster, target] = game.players.players;
    caster.stats.set('mp', 10);
    caster.stats.set('magic.attack', 10);
    target.stats.set('magic.defence', 2);
    target.stats.set('hp', 20);
    target.stats.set('resists.physical', 0);

    holySpark.cast(caster, target, game, { proc: 1 });

    expect(holySpark.cost).toBe(2);
    expect(caster.stats.val('mp')).toBe(8);
    expect(target.stats.val('hp')).toBe(18.44);
    expect(game.getRoundResults()[0]).toMatchObject({
      actionType: 'dmg-magic',
      action: 'Святая искра',
      effectType: EffectType.Clear,
      effect: 1.56,
    });
    expect(TestUtils.normalizeRoundHistory(game.getRoundResults())).toContain(
      `*${caster.nick}* направляет _Святую искру_ на *${target.nick}*`,
    );
  });

  it('calculates bad-magic chance using target magic defence and rank', () => {
    const [caster, target] = game.players.players;
    caster.stats.set('magic.attack', 9);
    target.stats.set('magic.defence', 3);

    const ctx = holySpark.createContext(caster, target, game, { proc: 1 });
    expect(holySpark.getChance(ctx)).toBeCloseTo(90 * (1 - Math.exp(-3)), 5);

    target.stats.set('magic.defence', 9);
    expect(holySpark.getChance(ctx)).toBeCloseTo(90 * (1 - Math.exp(-1)), 5);

    caster.magics = { holySpark: 3 };
    expect(holySpark.getChance(ctx)).toBeCloseTo(94 * (1 - Math.exp(-1)), 5);
  });
});
