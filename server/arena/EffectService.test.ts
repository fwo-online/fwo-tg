import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { EffectType } from '@fwo/shared';
import { attack } from '@/arena/actions';
import type { FailArgs } from '@/arena/Constuructors/types';
import { hasReasonActionType, isSuccessResult } from '@/arena/Constuructors/utils';
import { effectService } from '@/arena/EffectService';
import type GameService from '@/arena/GameService';
import { parry } from '@/arena/skills/parry';
import TestUtils from '@/utils/testUtils';

describe('EffectService.rawHeal', () => {
  it('caps the heal without dispatching onBeforeHealDeal, while heal() still does', async () => {
    const game = await TestUtils.createGame([{}, {}]);
    const [initiator, target] = game.players.players;

    for (const player of [initiator, target]) {
      player.affects.filterAffects(() => false);
    }

    let hookCalls = 0;
    initiator.affects.addEffect({
      action: attack.name,
      initiator,
      onBeforeHealDeal() {
        hookCalls++;
      },
    });

    target.stats.set('base.hp', 100);
    target.stats.set('hp', 50);

    const rawCtx = attack.createContext(initiator, target, game);
    rawCtx.status.effect = 80;
    expect(effectService.rawHeal(rawCtx)).toBe(50);
    expect(target.stats.val('hp')).toBe(100);
    expect(hookCalls).toBe(0);

    target.stats.set('hp', 50);
    const healCtx = attack.createContext(initiator, target, game);
    healCtx.status.effect = 80;
    expect(effectService.heal(healCtx)).toBe(50);
    expect(target.stats.val('hp')).toBe(100);
    expect(hookCalls).toBe(1);
  });

  it('never heals above max HP or for a nonpositive effect', async () => {
    const game = await TestUtils.createGame([{}, {}]);
    const [initiator, target] = game.players.players;

    target.stats.set('base.hp', 100);
    target.stats.set('hp', 95);

    const cappedCtx = attack.createContext(initiator, target, game);
    cappedCtx.status.effect = 20;
    expect(effectService.rawHeal(cappedCtx)).toBe(5);
    expect(target.stats.val('hp')).toBe(100);

    target.stats.set('hp', 20);
    const negativeCtx = attack.createContext(initiator, target, game);
    negativeCtx.status.effect = -5;
    expect(effectService.rawHeal(negativeCtx)).toBe(0);
    expect(target.stats.val('hp')).toBe(20);
  });
});

describe('EffectService damage hooks', () => {
  it('runs onBeforeTakeDamage after resists and before HP subtraction for damage and rawDamage', async () => {
    const game = await TestUtils.createGame([{}, {}]);
    const [attacker, target] = game.players.players;

    for (const player of [attacker, target]) {
      player.affects.filterAffects(() => false);
    }

    target.stats.set('base.hp', 100);
    target.stats.set('hp', 100);
    target.stats.set('resists.physical', 0.5);

    const events: string[] = [];
    target.affects.addPassive({
      action: 'parry',
      initiator: target,
      onBeforeTakeDamage(ctx) {
        events.push(`before:${ctx.status.effect}`);
        ctx.status.mulEffect(0.5);
      },
    });
    attacker.affects.addPassive({
      action: 'parry',
      initiator: attacker,
      onDamageDealt(ctx, _affect, direct) {
        events.push(`dealt:${direct}:${ctx.status.effect}`);
      },
    });

    const damageCtx = attack.createContext(attacker, target, game);
    damageCtx.status.setEffectPart(EffectType.Physical, 10);
    effectService.damage(damageCtx);
    expect(target.stats.val('hp')).toBe(97.5);

    const rawDamageCtx = attack.createContext(attacker, target, game);
    rawDamageCtx.status.setEffectPart(EffectType.Physical, 10);
    effectService.rawDamage(rawDamageCtx);
    expect(target.stats.val('hp')).toBe(95);

    expect(events).toEqual(['before:5', 'dealt:true:2.5', 'before:5', 'dealt:false:2.5']);
  });

  describe('failure notifications', () => {
    let game: GameService;

    beforeEach(async () => {
      TestUtils.mockRandom(0.5);
      game = await TestUtils.createGame([
        { weapon: { type: 'chop' } },
        { weapon: { type: 'chop' }, skills: { parry: 1 } },
      ]);

      const [attacker, defender] = game.players.players;
      for (const player of game.players.players) {
        player.proc = 1;
        player.affects.filterAffects(() => false);
        player.stats.set('hp', 100);
        player.stats.set('base.hp', 100);
        player.stats.set('en', 100);
        player.stats.set('static.defence', 0);
        player.stats.set('resists.physical', 1);
      }

      attacker.stats.set('attributes.dex', 1);
      attacker.stats.set('hit.physical.min', 1);
      attacker.stats.set('hit.physical.max', 1);
      defender.stats.set('attributes.dex', 9999);
    });

    afterEach(() => {
      TestUtils.restoreRandom();
    });

    it('notifies initiator and actual recipient of a receiver prevention with the same result', () => {
      const [attacker, defender] = game.players.players;
      const events: string[] = [];
      let failedResult: DeepReadonly<FailArgs> | undefined;
      let preventedResult: DeepReadonly<FailArgs> | undefined;

      attacker.affects.addPassive({
        action: 'parry',
        initiator: attacker,
        onAfterCastFailed(_ctx, _affect, result) {
          failedResult = result;
          events.push(`failed:${hasReasonActionType(result.reason, 'parry')}`);
        },
        onAfterCastPrevented() {
          events.push('failed:unexpected-prevented');
        },
      });
      defender.affects.addPassive({
        action: 'parry',
        initiator: defender,
        onAfterCastFailed() {
          events.push('prevented:unexpected-failed');
        },
        onAfterCastPrevented(_ctx, _affect, result) {
          preventedResult = result;
          events.push(`prevented:${result.target.id === defender.id}`);
        },
      });

      parry.cast(defender, defender, game, { proc: 1 });
      attack.cast(attacker, defender, game, { proc: 1 });

      expect(events).toEqual(['failed:true', 'prevented:true']);
      expect(preventedResult).toBe(failedResult);

      const loggedFailure = game
        .getRoundResults()
        .find((result) => !isSuccessResult(result) && result.action === attack.displayName);
      expect(Object.is(loggedFailure, failedResult)).toBe(true);
    });

    it('does not notify the recipient when the failure was not caused by a receiver check', async () => {
      game = await TestUtils.createGame([{}, {}]);
      const [attacker, defender] = game.players.players;
      const events: string[] = [];

      attacker.affects.addPassive({
        action: 'parry',
        initiator: attacker,
        onAfterCastFailed(_ctx, _affect, result) {
          events.push(`failed:${result.reason}`);
        },
        onAfterCastPrevented() {
          events.push('initiator:prevented');
        },
      });
      defender.affects.addPassive({
        action: 'parry',
        initiator: defender,
        onAfterCastFailed() {
          events.push('defender:failed');
        },
        onAfterCastPrevented() {
          events.push('defender:prevented');
        },
      });

      attack.cast(attacker, defender, game, { proc: 1 });

      expect(events).toEqual(['failed:NO_WEAPON']);
    });
  });
});
