import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { attack } from '@/arena/actions';
import { isSuccessResult } from '@/arena/Constuructors/utils';
import { bleeding } from '@/arena/effects';
import type GameService from '@/arena/GameService';
import MiscService from '@/arena/MiscService';
import TestUtils from '@/utils/testUtils';

// npm t server/arena/passiveSkills/survivalInstinct.test.ts

describe('survivalInstinct', () => {
  let game: GameService;
  let roll: ReturnType<typeof spyOn<typeof MiscService, 'rndm'>>;

  beforeEach(() => {
    TestUtils.mockRandom();
  });

  afterEach(() => {
    roll?.mockRestore();
    TestUtils.restoreRandom();
  });

  async function createGame(rank = 1) {
    game = await TestUtils.createGame([
      { weapon: { type: 'chop' }, passiveSkills: { survivalInstinct: rank } },
      { weapon: { type: 'chop' } },
    ]);
    const [scout, attacker] = game.players.players;
    attacker.proc = 1;
    return { scout, attacker };
  }

  it('dodges a physical attack strictly below 35% HP', async () => {
    const { scout, attacker } = await createGame(3);
    scout.stats.set('hp', 2);
    roll = spyOn(MiscService, 'rndm').mockReturnValue(8);

    const hpBefore = scout.stats.val('hp');
    attack.cast(attacker, scout, game);

    expect(scout.stats.val('hp')).toBe(hpBefore);
    expect(TestUtils.normalizeRoundHistory(game.getRoundResults())).toMatchSnapshot();
  });

  it('uses the rank chance independently', async () => {
    for (const [rank, shouldDodge] of [
      [1, false],
      [2, true],
      [3, true],
    ] as const) {
      const { scout, attacker } = await createGame(rank);
      scout.stats.set('hp', 2);
      roll = spyOn(MiscService, 'rndm').mockReturnValue(8);

      const hpBefore = scout.stats.val('hp');
      attack.cast(attacker, scout, game);

      if (shouldDodge) {
        expect(scout.stats.val('hp')).toBe(hpBefore);
      } else {
        expect(scout.stats.val('hp')).toBeLessThan(hpBefore);
      }
      roll.mockRestore();
    }
  });

  it('does not dodge at exactly 35% HP', async () => {
    const { scout, attacker } = await createGame(3);
    scout.stats.set('base.hp', 100);
    scout.stats.set('hp', 35);
    roll = spyOn(MiscService, 'rndm').mockReturnValue(8);

    attack.cast(attacker, scout, game);

    const result = game.getRoundResults().find((item) => item.action === attack.displayName);
    expect(result && isSuccessResult(result)).toBe(true);
  });

  it('ignores nonphys damage, including zero dot ticks', async () => {
    const { scout, attacker } = await createGame(3);
    scout.stats.set('hp', 2);
    roll = spyOn(MiscService, 'rndm').mockReturnValue(1);

    const addBleed = (value: number) => {
      scout.affects.addLongEffect({
        action: bleeding.name,
        initiator: attacker,
        value,
        proc: 1,
        duration: 2,
        onCast(game, affect) {
          bleeding.castLongEffect(attacker, scout, game, affect);
        },
      });
      const effect = scout.affects.getEffectsByAction(bleeding.name).at(-1);
      if (!effect) {
        throw new Error('bleeding long effect was not created');
      }
      return effect;
    };

    const before = scout.stats.val('hp');
    const bleed = addBleed(1);
    bleed.onCast?.(game, bleed);
    expect(scout.stats.val('hp')).toBeCloseTo(before - 1, 2);
    expect(roll).not.toHaveBeenCalled();

    const beforeZero = scout.stats.val('hp');
    const zero = addBleed(0);
    zero.onCast?.(game, zero);
    expect(scout.stats.val('hp')).toBe(beforeZero);
  });
});
