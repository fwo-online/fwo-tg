import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { CharacterClass } from '@fwo/shared';
import { asleep } from '@/arena/effects';
import type GameService from '@/arena/GameService';
import TestUtils from '@/utils/testUtils';
import { handsHeal, protect } from '../actions';
import { attack } from '../actions/attack';
import { berserk } from '../skills';
import { sleep } from './sleep';

// npm t server/arena/magics/sleep.test.ts

describe('sleep', () => {
  let game: GameService;

  beforeEach(async () => {
    game = await TestUtils.createGame([
      {
        prof: CharacterClass.Mage,
        magics: { sleep: 3 },
      },
      {
        prof: CharacterClass.Warrior,
        skills: { berserk: 1 },
        weapon: {},
      },
      {
        prof: CharacterClass.Mage,
        magics: { sleep: 3 },
      },
    ]);

    spyOn(sleep, 'getChance').mockReturnValue(100);
    TestUtils.mockRandom();
  });

  afterEach(() => {
    spyOn(sleep, 'getChance').mockRestore();
    TestUtils.restoreRandom();
  });

  it('target should sleep and not be able to attack', async () => {
    game.players.players[0].stats.set('mp', 99);

    sleep.cast(game.players.players[0], game.players.players[1], game, { proc: 1 });

    attack.cast(game.players.players[1], game.players.players[0], game, { proc: 0.25 });
    protect.cast(game.players.players[1], game.players.players[0], game, { proc: 0.25 });
    handsHeal.cast(game.players.players[1], game.players.players[1], game, { proc: 0.25 });
    berserk.cast(game.players.players[1], game.players.players[1], game, { proc: 0.25 });

    expect(TestUtils.normalizeRoundHistory(game.getRoundResults())).toMatchSnapshot();
  });

  it('should handle several casters', async () => {
    game.players.players[0].stats.set('mp', 99);
    game.players.players[2].stats.set('mp', 99);

    sleep.cast(game.players.players[0], game.players.players[1], game, { proc: 1 });
    sleep.cast(game.players.players[2], game.players.players[1], game, { proc: 1 });

    attack.cast(game.players.players[1], game.players.players[0], game, { proc: 0.25 });
    protect.cast(game.players.players[1], game.players.players[0], game, { proc: 0.25 });
    handsHeal.cast(game.players.players[1], game.players.players[1], game, { proc: 0.25 });
    berserk.cast(game.players.players[1], game.players.players[1], game, { proc: 0.25 });

    expect(TestUtils.normalizeRoundHistory(game.getRoundResults())).toMatchSnapshot();
  });

  it('should apply effect', async () => {
    game.players.players[0].stats.set('mp', 99);

    sleep.cast(game.players.players[0], game.players.players[1], game, { proc: 1 });

    expect(game.players.players[1].affects.getEffectsByAction(asleep.name)).toHaveLength(1);
  });
});
