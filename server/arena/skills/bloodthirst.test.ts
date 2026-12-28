import { expect, it, spyOn } from 'bun:test';
import { attack } from '@/arena/actions';
import { isSuccessResult } from '@/arena/Constuructors/utils';
import { effectService } from '@/arena/EffectService';
import MiscService from '@/arena/MiscService';
import { madness } from '@/arena/magics/madness';
import TestUtils from '@/utils/testUtils';
import { bloodthirst } from './bloodthirst';

it('heals the attacker for a share of actual HP damage after a physical attack', async () => {
  const game = await TestUtils.createGame([
    { skills: { bloodthirst: 3 }, weapon: { type: 'cut' } },
    {},
  ]);
  const [attacker, target] = game.players.players;

  for (const player of [attacker, target]) {
    player.affects.filterAffects(() => false);
  }

  attacker.stats.set('hp', 50);
  attacker.stats.set('base.hp', 100);
  attacker.stats.set('en', 50);
  target.stats.set('hp', 10);

  const roll = spyOn(MiscService, 'rndm').mockReturnValue(1);
  try {
    bloodthirst.cast(attacker, attacker, game, { proc: 1 });
    expect(attacker.affects.getEffectsByAction('bloodthirst')).toHaveLength(1);

    const rawCtx = attack.createContext(attacker, target, game, { proc: 1 });
    rawCtx.status.effect = 1;
    effectService.rawDamage(rawCtx);
    expect(attacker.stats.val('hp')).toBe(50);
    target.stats.set('hp', 10);

    const resultsBeforeAttack = game.getRoundResults().length;
    const ctx = attack.createContext(attacker, target, game, { proc: 1 });
    ctx.status.effect = 50;
    effectService.damage(ctx);
    // 10 -> -40: only the 10 points above zero are healable.
    expect(target.stats.val('hp')).toBe(-40);
    expect(attacker.stats.val('hp')).toBe(52.5);
    expect(game.getRoundResults()).toHaveLength(resultsBeforeAttack);

    attack.next(ctx);
    const newResults = game.getRoundResults().slice(resultsBeforeAttack);
    expect(newResults).toHaveLength(1);
    const [result] = newResults.filter(isSuccessResult);
    expect(result.affects).toHaveLength(1);
    expect(result.affects?.[0]).toMatchObject({ actionType: 'heal', effect: 2.5, expArr: [] });
    expect(result.affects?.[0].initiator).toBe(attacker);
    expect(result.affects?.[0].target).toBe(attacker);
    expect(game.history.getPlayersPerformance()[attacker.id].heal).toBe(2.5);
    expect(TestUtils.normalizeRoundHistory(game.getRoundResults())).toMatchSnapshot();
  } finally {
    roll.mockRestore();
  }
});

it('does not heal from damage below zero or without a positive effect', async () => {
  const game = await TestUtils.createGame([{ skills: { bloodthirst: 3 } }, {}]);
  const [attacker, target] = game.players.players;

  for (const player of [attacker, target]) {
    player.affects.filterAffects(() => false);
  }

  attacker.stats.set('hp', 50);
  attacker.stats.set('base.hp', 100);
  attacker.stats.set('en', 50);

  const roll = spyOn(MiscService, 'rndm').mockReturnValue(1);
  try {
    bloodthirst.cast(attacker, attacker, game, { proc: 1 });

    target.stats.set('hp', -5);
    const negativeCtx = attack.createContext(attacker, target, game, { proc: 1 });
    negativeCtx.status.effect = 10;
    effectService.damage(negativeCtx);
    expect(target.stats.val('hp')).toBe(-15);
    expect(attacker.stats.val('hp')).toBe(50);

    target.stats.set('hp', 50);
    const zeroCtx = attack.createContext(attacker, target, game, { proc: 1 });
    zeroCtx.status.effect = 0;
    effectService.damage(zeroCtx);
    expect(target.stats.val('hp')).toBe(50);
    expect(attacker.stats.val('hp')).toBe(50);
  } finally {
    roll.mockRestore();
  }
});

it('does not heal a self-hit even when a receive hook changes the HP first', async () => {
  const game = await TestUtils.createGame([{ skills: { bloodthirst: 3 } }, {}]);
  const [attacker, target] = game.players.players;

  for (const player of [attacker, target]) {
    player.affects.filterAffects(() => false);
  }

  attacker.stats.set('hp', 25);
  attacker.stats.set('base.hp', 100);
  attacker.stats.set('en', 50);

  const roll = spyOn(MiscService, 'rndm').mockReturnValue(1);
  try {
    bloodthirst.cast(attacker, attacker, game, { proc: 1 });
    // Madness redirects the attack to the initiator.
    attacker.affects.addEffect({
      action: madness.name,
      initiator: target,
      onBeforeDamageDeal(ctx, affect) {
        madness.onBeforeDamageDeal(ctx, affect);
      },
    });
    // Real Light Shield also damages the caster in onDamageReceived, before
    // any onDamageDealt. Use a deterministic nested hit in the same phase.
    let reflected = false;
    attacker.affects.addEffect({
      action: 'lightShield',
      initiator: target,
      onDamageReceived(ctx) {
        if (reflected || ctx.action.name !== 'attack') {
          return;
        }
        reflected = true;

        const reflectCtx = attack.createContext(target, ctx.target, game, { proc: 1 });
        reflectCtx.status.effect = 10;
        effectService.rawDamage(reflectCtx);
      },
    });

    const ctx = attack.createContext(attacker, target, game, { proc: 1 });
    ctx.status.effect = 20;
    effectService.damage(ctx);
    // 25 - 20 = 5, then the receive hook drops the same player to -5.
    // Self-hit is excluded, so no recovery follows.
    expect(attacker.stats.val('hp')).toBe(-5);

    attack.next(ctx);
    const result = game.getRoundResults().filter(isSuccessResult).at(-1);
    expect(result?.affects?.find((affect) => affect.actionType === 'heal')).toBeUndefined();
    expect(result?.hp).toBe(-5);
  } finally {
    roll.mockRestore();
  }
});

it('normalizes the healable base at HP precision before applying the ratio', async () => {
  const game = await TestUtils.createGame([{ skills: { bloodthirst: 3 } }, {}]);
  const [attacker, target] = game.players.players;

  for (const player of [attacker, target]) {
    player.affects.filterAffects(() => false);
  }

  attacker.stats.set('hp', 50);
  attacker.stats.set('base.hp', 100);
  attacker.stats.set('en', 50);
  target.stats.set('hp', 10);

  const roll = spyOn(MiscService, 'rndm').mockReturnValue(1);
  try {
    bloodthirst.cast(attacker, attacker, game, { proc: 1 });

    const ctx = attack.createContext(attacker, target, game, { proc: 1 });
    ctx.status.effect = 2.02;
    effectService.damage(ctx);
    expect(target.stats.val('hp')).toBe(7.98);
    expect(attacker.stats.val('hp')).toBe(50.51);

    attack.next(ctx);
    const result = game.getRoundResults().filter(isSuccessResult).at(-1);
    expect(result?.affects?.find((affect) => affect.actionType === 'heal')).toMatchObject({
      effect: 0.51,
    });
  } finally {
    roll.mockRestore();
  }
});

it('does not heal when Madness redirects the attack to the initiator', async () => {
  const game = await TestUtils.createGame([{ skills: { bloodthirst: 3 } }, {}]);
  const [attacker, target] = game.players.players;

  for (const player of [attacker, target]) {
    player.affects.filterAffects(() => false);
  }

  attacker.stats.set('hp', 50);
  attacker.stats.set('base.hp', 100);
  attacker.stats.set('en', 50);
  target.stats.set('hp', 100);

  const roll = spyOn(MiscService, 'rndm').mockReturnValue(1);
  try {
    bloodthirst.cast(attacker, attacker, game, { proc: 1 });
    // Madness redirects the attack to the initiator; Bloodthirst skips
    // self-hits and must not add a nested heal record.
    attacker.affects.addEffect({
      action: madness.name,
      initiator: target,
      onBeforeDamageDeal(ctx, affect) {
        madness.onBeforeDamageDeal(ctx, affect);
      },
    });

    const ctx = attack.createContext(attacker, target, game, { proc: 1 });
    ctx.status.effect = 20;
    effectService.damage(ctx);
    expect(ctx.target).toBe(attacker);
    expect(attacker.stats.val('hp')).toBe(30);

    attack.next(ctx);
    const result = game.getRoundResults().filter(isSuccessResult).at(-1);
    expect(result?.hp).toBe(30);
    expect(result?.affects?.find((affect) => affect.actionType === 'heal')).toBeUndefined();
  } finally {
    roll.mockRestore();
  }
});
