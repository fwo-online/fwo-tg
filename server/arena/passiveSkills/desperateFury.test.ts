import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { EffectType } from '@fwo/shared';
import { attack } from '@/arena/actions';
import { effectService } from '@/arena/EffectService';
import type GameService from '@/arena/GameService';
import magicArrow from '@/arena/magics/magicArrow';
import TestUtils from '@/utils/testUtils';
import { desperateFury } from './desperateFury';

describe('desperateFury', () => {
  let game: GameService;

  beforeEach(async () => {
    game = await TestUtils.createGame([
      { weapon: {}, passiveSkills: { desperateFury: 1 } },
      { weapon: {} },
    ]);

    const [attacker] = game.players.players;
    attacker.proc = 1;
    attacker.stats.set('base.hp', 100);
    attacker.stats.set('hp', 20);
    attacker.stats.set('hit.physical.min', 1);
    attacker.stats.set('hit.physical.max', 1);

    TestUtils.mockRandom(0.5);
  });

  afterEach(() => {
    TestUtils.restoreRandom();
  });

  function castAttack() {
    const [attacker, defender] = game.players.players;
    attack.cast(attacker, defender, game);
    return attack.status.effect;
  }

  it('applies the 10/20/25% bonus at each rank while below 30% hp', () => {
    const [attacker] = game.players.players;

    for (const [rank, expected] of [
      [1, 1.1],
      [2, 1.2],
      [3, 1.25],
    ] as const) {
      attacker.passiveSkills.desperateFury = rank;
      expect(castAttack()).toBe(expected);
    }
  });

  it('applies before target resists and rounds the boosted part first', () => {
    const [attacker, defender] = game.players.players;
    attacker.passiveSkills.desperateFury = 3;
    defender.stats.set('resists.physical', 0.9);

    const local = attack.cloneAction();
    const ctx = local.createContext(attacker, defender, game);
    ctx.status.setEffectPart(EffectType.Physical, 1.01);
    effectService.damage(ctx, local);

    // 1.01 * 1.25 = 1.26 (HP precision), then * 0.9 = 1.134 -> 1.13.
    expect(ctx.status.effect).toBe(1.13);
  });

  it('records the bonus on a successful zero-damage hit', () => {
    const [attacker, defender] = game.players.players;
    attacker.passiveSkills.desperateFury = 2;

    const local = attack.cloneAction();
    const ctx = local.createContext(attacker, defender, game);
    ctx.status.setEffectPart(EffectType.Physical, 0);
    effectService.damage(ctx, local);

    expect(ctx.status.effect).toBe(0);
    expect(
      ctx.status.affects.find(({ action }) => action === desperateFury.displayName),
    ).toMatchObject({ effect: 20 });
  });

  it('does not apply at exactly 30% hp but applies strictly below it', () => {
    const [attacker] = game.players.players;
    attacker.passiveSkills.desperateFury = 2;

    attacker.stats.set('hp', 30);
    expect(castAttack()).toBe(1);

    attacker.stats.set('hp', 29);
    expect(castAttack()).toBe(1.2);
  });

  it('re-evaluates the threshold before each hit', () => {
    const [attacker] = game.players.players;
    attacker.passiveSkills.desperateFury = 3;

    attacker.stats.set('hp', 31);
    expect(castAttack()).toBe(1);

    attacker.stats.set('hp', 29);
    expect(castAttack()).toBe(1.25);
  });

  it('boosts direct magic but not raw damage', () => {
    const [attacker, defender] = game.players.players;
    attacker.passiveSkills.desperateFury = 2;

    const magic = magicArrow.cloneAction();
    const magicCtx = magic.createContext(attacker, defender, game);
    magicCtx.status.setEffectPart(magic.effectType ?? EffectType.Physical, 1);
    effectService.damage(magicCtx, magic);
    expect(magicCtx.status.effect).toBe(1.2);

    const raw = magicArrow.cloneAction();
    const rawCtx = raw.createContext(attacker, defender, game);
    rawCtx.status.setEffectPart(raw.effectType ?? EffectType.Physical, 1);
    effectService.rawDamage(rawCtx, raw);
    expect(rawCtx.status.effect).toBe(1);
  });

  it('ignores non-matching action types', () => {
    const [attacker, defender] = game.players.players;
    attacker.passiveSkills.desperateFury = 2;

    const local = attack.cloneAction();
    local.actionType = 'dmg-magic-long';
    const ctx = local.createContext(attacker, defender, game);
    ctx.status.setEffectPart(EffectType.Physical, 1);
    effectService.damage(ctx, local);
    expect(ctx.status.effect).toBe(1);
  });

  it('logs the cause and percentage on a below-threshold hit', async () => {
    game = await TestUtils.createGame([
      { nickname: 'Берсерк', weapon: {}, passiveSkills: { desperateFury: 2 } },
      { nickname: 'Стражник', weapon: {} },
    ]);

    const [attacker, defender] = game.players.players;
    attacker.proc = 1;
    attacker.stats.set('base.hp', 100);
    attacker.stats.set('hp', 20);
    attacker.stats.set('hit.physical.min', 1);
    attacker.stats.set('hit.physical.max', 1);
    defender.stats.set('hp', 100);

    attack.cast(attacker, defender, game);

    expect(defender.stats.val('hp')).toBe(98.8);
    expect(TestUtils.normalizeRoundHistory(game.getRoundResults())).toMatchSnapshot();
  });
});
