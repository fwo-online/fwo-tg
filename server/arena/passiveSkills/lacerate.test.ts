import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { attack } from '@/arena/actions';
import type GameService from '@/arena/GameService';
import MiscService from '@/arena/MiscService';
import { curse } from '@/arena/magics/curse';
import exorcism from '@/arena/magics/exorcism';
import TestUtils from '@/utils/testUtils';
import { lacerate } from './lacerate';

// npm t server/arena/passiveSkills/lacerate.test.ts

describe('lacerate', () => {
  let game: GameService;
  let originalChance: number[];

  beforeEach(async () => {
    originalChance = [...lacerate.chance];
    game = await TestUtils.createGame([
      {
        passiveSkills: { lacerate: 1 },
        magics: { bleeding: 1 },
        harks: { int: 20, str: 10, wis: 10, con: 10, dex: 10 },
        weapon: { type: 'cut' },
      },
      {},
    ]);

    TestUtils.mockRandom();
    lacerate.chance = lacerate.chance.map(() => 100);
  });

  afterEach(() => {
    lacerate.chance = originalChance;
    TestUtils.restoreRandom();
  });

  it('should apply bleeding', () => {
    game.players.players[0].proc = 1;

    attack.cast(game.players.players[0], game.players.players[1], game);

    const effects = game.players.players[1].affects.getEffectsByAction('bleeding');
    expect(effects).toHaveLength(1);

    effects[0].onCast?.(game, effects[0]);
    expect(TestUtils.normalizeRoundHistory(game.getRoundResults())).toMatchSnapshot();
  });

  it('should apply bleeding with thrust weapon', async () => {
    game = await TestUtils.createGame([
      {
        passiveSkills: { lacerate: 1 },
        magics: { bleeding: 1 },
        harks: { int: 20, str: 10, wis: 10, con: 10, dex: 10 },
        weapon: { type: 'thrust' },
      },
      {},
    ]);
    game.players.players[0].proc = 1;

    attack.cast(game.players.players[0], game.players.players[1], game);

    const effects = game.players.players[1].affects.getEffectsByAction('bleeding');
    expect(effects).toHaveLength(1);

    effects[0].onCast?.(game, effects[0]);
    expect(TestUtils.normalizeRoundHistory(game.getRoundResults())).toMatchSnapshot();
  });

  it('uses only physical part, rank proc, exactly two ticks and restores proc', async () => {
    game = await TestUtils.createGame([
      {
        passiveSkills: { lacerate: 3 },
        magics: { bleeding: 1 },
        harks: { int: 20, str: 10, wis: 10, con: 10, dex: 10 },
        weapon: { type: 'cut' },
      },
      {},
    ]);
    const [attacker, defender] = game.players.players;
    attacker.proc = 0.5;
    attacker.stats.set('hit.physical.min', 10);
    attacker.stats.set('hit.physical.max', 10);
    attacker.stats.set('hit.fire.min', 10);
    attacker.stats.set('hit.fire.max', 10);

    attack.cast(attacker, defender, game);

    const [bleed] = defender.affects.getEffectsByAction('bleeding');
    if (bleed?.type !== 'long-effect') {
      throw new Error('bleeding long effect was not created');
    }
    expect(bleed).toMatchObject({ duration: 2, proc: 0.6, value: 5 });

    const hpAfterAttack = defender.stats.val('hp');
    attacker.proc = 0.75;
    const dice = spyOn(MiscService, 'dice');
    try {
      bleed.onCast?.(game, bleed);
      expect(dice).not.toHaveBeenCalled();
      expect(attacker.proc).toBe(0.75);
      expect(defender.stats.val('hp')).toBeCloseTo(hpAfterAttack - 3, 2);

      defender.affects.refresh();
      expect(bleed.duration).toBe(1);
      bleed.onCast?.(game, bleed);
      expect(defender.stats.val('hp')).toBeCloseTo(hpAfterAttack - 6, 2);

      defender.affects.refresh();
      expect(defender.affects.getEffectsByAction('bleeding')).toHaveLength(0);
    } finally {
      dice.mockRestore();
    }

    expect(TestUtils.normalizeRoundHistory(game.getRoundResults())).toMatchSnapshot();
  });

  it('awards no XP for an ally bleed tick without Glitch', async () => {
    game = await TestUtils.createGame([
      {
        passiveSkills: { lacerate: 1 },
        magics: { bleeding: 1 },
        harks: { int: 20, str: 10, wis: 10, con: 10, dex: 10 },
        weapon: { type: 'cut' },
      },
      {},
    ]);
    const [attacker] = game.players.players;
    attacker.proc = 1;

    attack.cast(attacker, attacker, game);

    const [bleed] = attacker.affects.getEffectsByAction('bleeding');
    if (bleed?.type !== 'long-effect') {
      throw new Error('bleeding long effect was not created');
    }

    const expBefore = attacker.stats.val('exp');
    bleed.onCast?.(game, bleed);
    expect(attacker.stats.val('exp')).toBe(expBefore);
  });

  it('deals damage and awards inherited phys XP on an enemy bleed tick', async () => {
    game = await TestUtils.createGame([
      {
        passiveSkills: { lacerate: 1 },
        magics: { bleeding: 1 },
        harks: { int: 20, str: 10, wis: 10, con: 10, dex: 10 },
        weapon: { type: 'cut' },
      },
      {},
    ]);
    const [attacker, target] = game.players.players;
    attacker.proc = 1;

    attack.cast(attacker, target, game);

    const [bleed] = target.affects.getEffectsByAction('bleeding');
    if (bleed?.type !== 'long-effect') {
      throw new Error('bleeding long effect was not created');
    }

    const hpBefore = target.stats.val('hp');
    const expBefore = attacker.stats.val('exp');
    bleed.onCast?.(game, bleed);
    const damage = hpBefore - target.stats.val('hp');
    expect(damage).toBeGreaterThan(0);
    expect(attacker.stats.val('exp')).toBe(expBefore + Math.round(damage * 8));
  });

  it('Exorcism removes eligible magic but leaves physical bleeding', async () => {
    game = await TestUtils.createGame([
      {
        passiveSkills: { lacerate: 1 },
        magics: { bleeding: 1 },
        harks: { int: 20, str: 10, wis: 10, con: 10, dex: 10 },
        weapon: { type: 'cut' },
      },
      {},
      { magics: { curse: 1, exorcism: 3 } },
    ]);
    const [attacker, target, priest] = game.players.players;
    attacker.proc = 1;
    priest.stats.set('mp', 100);
    priest.stats.set('magic.attack', 100);
    target.stats.set('magic.defence', 1);

    attack.cast(attacker, target, game);
    curse.cast(priest, target, game);
    expect(target.affects.getEffectsByAction('bleeding')).toHaveLength(1);
    expect(target.affects.getEffectsByAction('curse')).toHaveLength(1);

    exorcism.cast(priest, target, game);
    expect(target.affects.getEffectsByAction('curse')).toHaveLength(0);
    expect(target.affects.getEffectsByAction('bleeding')).toHaveLength(1);
  });

  it('should not apply bleeding with chop weapon', async () => {
    game = await TestUtils.createGame([
      {
        passiveSkills: { lacerate: 1 },
        magics: { bleeding: 1 },
        harks: { int: 20, str: 10, wis: 10, con: 10, dex: 10 },
        weapon: { type: 'chop' },
      },
      {},
    ]);
    game.players.players[0].proc = 1;

    attack.cast(game.players.players[0], game.players.players[1], game);

    expect(game.players.players[1].affects.getEffectsByAction('bleeding')).toHaveLength(0);
  });
});
