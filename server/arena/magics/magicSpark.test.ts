import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { CharacterClass, EffectType } from '@fwo/shared';
import type GameService from '@/arena/GameService';
import TestUtils from '@/utils/testUtils';
import magicSpark from './magicSpark';

describe('magicSpark', () => {
  let game: GameService;

  beforeEach(async () => {
    game = await TestUtils.createGame([
      { prof: CharacterClass.Mage, magics: { magicSpark: 1 } },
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

    magicSpark.cast(caster, target, game, { proc: 1 });

    expect(magicSpark.cost).toBe(2);
    expect(caster.stats.val('mp')).toBe(8);
    expect(target.stats.val('hp')).toBe(18.44);
    expect(game.getRoundResults()[0]).toMatchObject({
      actionType: 'dmg-magic',
      action: 'Магическая искра',
      effectType: EffectType.Clear,
      effect: 1.56,
    });
    expect(TestUtils.normalizeRoundHistory(game.getRoundResults())).toContain(
      `*${caster.nick}* выпускает _Магическую искру_ в *${target.nick}*`,
    );
  });

  it('calculates bad-magic chance using target magic defence and rank', () => {
    const [caster, target] = game.players.players;
    caster.stats.set('magic.attack', 10);
    target.stats.set('magic.defence', 5);

    const ctx = magicSpark.createContext(caster, target, game, { proc: 1 });
    expect(magicSpark.getChance(ctx)).toBeCloseTo(90 * (1 - Math.exp(-2)), 5);

    target.stats.set('magic.defence', 10);
    expect(magicSpark.getChance(ctx)).toBeCloseTo(90 * (1 - Math.exp(-1)), 5);

    caster.magics = { magicSpark: 3 };
    expect(magicSpark.getChance(ctx)).toBeCloseTo(94 * (1 - Math.exp(-1)), 5);
  });
});
