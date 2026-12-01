import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { attack } from '@/arena/actions';
import type { FailArgs } from '@/arena/Constuructors/types';
import { hasReasonActionType, isSuccessResult } from '@/arena/Constuructors/utils';
import type GameService from '@/arena/GameService';
import PassiveSkillService from '@/arena/PassiveSkillService';
import { dodge } from '@/arena/skills/dodge';
import { help } from '@/arena/skills/help';
import { parry } from '@/arena/skills/parry';
import TestUtils from '@/utils/testUtils';
import { riposte } from './riposte';

const getReasonActionType = (reason: DeepReadonly<FailArgs['reason']>) =>
  typeof reason === 'string'
    ? reason
    : 'actionType' in reason
      ? reason.actionType
      : reason[0]?.actionType;

describe('riposte', () => {
  let game: GameService;

  beforeEach(async () => {
    game = await TestUtils.createGame([
      {
        weapon: { type: 'chop' },
        skills: { parry: 1 },
        passiveSkills: { riposte: 1 },
      },
      {
        weapon: { type: 'chop' },
        skills: { parry: 1 },
        passiveSkills: { riposte: 1 },
      },
    ]);

    for (const player of game.players.players) {
      player.proc = 1;
      player.stats.set('hp', 100);
      player.stats.set('base.hp', 100);
      player.stats.set('static.defence', 0);
      player.stats.set('resists.physical', 1);
    }

    const [attacker, defender] = game.players.players;
    attacker.stats.set('attributes.dex', 1);
    attacker.stats.set('hit.physical.min', 1);
    attacker.stats.set('hit.physical.max', 1);
    defender.stats.set('attributes.dex', 9999);
    defender.stats.set('hit.physical.min', 10);
    defender.stats.set('hit.physical.max', 10);

    TestUtils.mockRandom(0.5);
  });

  afterEach(() => {
    TestUtils.restoreRandom();
  });

  it('counterattacks at 20/40/60% proc and restores the previous proc', () => {
    const [attacker, defender] = game.players.players;
    parry.cast(defender, defender, game);
    const previousProc = defender.proc;

    for (const [rank, expectedDamage] of [
      [1, 2],
      [2, 4],
      [3, 6],
    ] as const) {
      defender.passiveSkills.riposte = rank;
      attacker.stats.set('hp', 100);

      attack.cast(attacker, defender, game);

      expect(attacker.stats.val('hp')).toBe(100 - expectedDamage);
      expect(defender.stats.val('hp')).toBe(100);
      expect(defender.proc).toBe(previousProc);
    }
  });

  it('notifies original attacker and actual rescuer after Help, before the counter', async () => {
    game = await TestUtils.createGame([
      { weapon: { type: 'chop' } },
      {
        weapon: { type: 'chop' },
        skills: { help: 1, parry: 1 },
        passiveSkills: { riposte: 1 },
      },
      { weapon: { type: 'chop' } },
    ]);

    const [attacker, rescuer, ally] = game.players.players;
    for (const player of game.players.players) {
      player.proc = 1;
      player.stats.set('hp', 100);
      player.stats.set('base.hp', 100);
      player.stats.set('static.defence', 0);
      player.stats.set('resists.physical', 1);
    }

    attacker.stats.set('attributes.dex', 1);
    attacker.stats.set('hit.physical.min', 1);
    attacker.stats.set('hit.physical.max', 1);
    rescuer.stats.set('attributes.dex', 9999);
    rescuer.stats.set('hit.physical.min', 10);
    rescuer.stats.set('hit.physical.max', 10);
    rescuer.stats.set('en', 100);

    const events: string[] = [];
    const failureCount = () =>
      game
        .getRoundResults()
        .filter((result) => !isSuccessResult(result) && result.action === attack.displayName)
        .length;
    let failedResult: DeepReadonly<FailArgs> | undefined;
    let preventedResult: DeepReadonly<FailArgs> | undefined;

    attacker.affects.addPassive({
      action: 'parry',
      initiator: attacker,
      onAfterCastFailed(_ctx, action, _affect, result) {
        failedResult = result;
        events.push(
          `failed:${action.name}:${getReasonActionType(result.reason)}:${failureCount()}`,
        );
      },
      onAfterCastPrevented() {
        events.push('failed:unexpected-prevented');
      },
    });

    rescuer.affects.addPassive({
      action: 'parry',
      initiator: rescuer,
      onAfterCastFailed() {
        events.push('prevented:unexpected-failed');
      },
      onAfterCastPrevented(ctx, action, _affect, result) {
        preventedResult = result;
        const finalReason = hasReasonActionType(result.reason, 'parry') ? 'parry' : 'other';
        events.push(
          `prevented:${action.name}:${finalReason}:${ctx.initiator.id === attacker.id}:${result.target.id === rescuer.id}:${failureCount()}`,
        );
      },
    });

    parry.cast(rescuer, rescuer, game);
    help.cast(rescuer, ally, game);
    attack.cast(attacker, ally, game);

    expect(events).toEqual(['failed:attack:parry:1', 'prevented:attack:parry:true:true:1']);
    expect(preventedResult).toBe(failedResult);

    const results = game.getRoundResults();
    const loggedFailure = results.find(
      (result) => !isSuccessResult(result) && result.action === attack.displayName,
    );
    expect(Object.is(loggedFailure, failedResult)).toBe(true);
    const failure = results.findIndex(
      (result) => !isSuccessResult(result) && result.action === attack.displayName,
    );
    const counter = results.findIndex(
      (result) =>
        isSuccessResult(result) &&
        result.action === attack.displayName &&
        result.initiator === rescuer &&
        result.target === attacker,
    );
    expect(failure).toBeGreaterThanOrEqual(0);
    expect(counter).toBeGreaterThan(failure);
  });

  it('notifies only the actor for NO_WEAPON', async () => {
    game = await TestUtils.createGame([{}, {}]);
    const [attacker, defender] = game.players.players;
    const events: string[] = [];

    attacker.affects.addPassive({
      action: 'parry',
      initiator: attacker,
      onAfterCastFailed(_ctx, _action, _affect, result) {
        events.push(`failed:${result.reason}`);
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

    attack.cast(attacker, defender, game);

    expect(events).toEqual(['failed:NO_WEAPON']);
  });

  it('reports the actual dodge effect key and does not trigger Riposte', async () => {
    game = await TestUtils.createGame([
      { weapon: { type: 'chop' } },
      { weapon: { type: 'chop' }, skills: { dodge: 1 }, passiveSkills: { riposte: 1 } },
    ]);
    const [attacker, defender] = game.players.players;
    for (const player of game.players.players) {
      player.proc = 1;
      player.stats.set('hp', 100);
      player.stats.set('base.hp', 100);
      player.stats.set('static.defence', 0);
      player.stats.set('resists.physical', 1);
    }
    attacker.stats.set('attributes.dex', 1);
    defender.stats.set('attributes.dex', 9999);
    defender.stats.set('en', 100);

    expect(defender.affects.getEffectsByAction('riposte')).toHaveLength(1);

    const events: string[] = [];
    defender.affects.addPassive({
      action: 'dodge',
      initiator: defender,
      onAfterCastPrevented(_ctx, action, _affect, result) {
        const finalReason = hasReasonActionType(result.reason, 'dodge') ? 'dodge' : 'other';
        events.push(`${action.name}:${finalReason}:${result.target.id === defender.id}`);
      },
    });

    dodge.cast(defender, defender, game);
    attack.cast(attacker, defender, game);

    expect(events).toEqual(['attack:dodge:true']);
    expect(attacker.stats.val('hp')).toBe(100);
    expect(defender.stats.val('hp')).toBe(100);
  });

  it('notifies only the actor for a real miss', async () => {
    game = await TestUtils.createGame([
      { weapon: { type: 'chop' }, passiveSkills: { fatesMiss: 1 } },
      { weapon: { type: 'chop' } },
    ]);
    const [attacker, defender] = game.players.players;
    for (const player of game.players.players) {
      player.proc = 1;
      player.stats.set('hp', 100);
      player.stats.set('base.hp', 100);
      player.stats.set('static.defence', 0);
      player.stats.set('resists.physical', 1);
    }

    const events: string[] = [];
    attacker.affects.addPassive({
      action: 'parry',
      initiator: attacker,
      onAfterCastFailed(_ctx, _action, _affect, result) {
        events.push(`failed:${getReasonActionType(result.reason)}`);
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

    TestUtils.restoreRandom();
    TestUtils.mockRandom(0.01);
    attack.cast(attacker, defender, game);

    expect(events).toEqual(['failed:miss']);
    expect(attacker.stats.val('hp')).toBe(100);
    expect(defender.stats.val('hp')).toBe(100);
  });

  it('does not counter or notify when the parry is cancelled by onCastFail', () => {
    const [attacker, defender] = game.players.players;
    const events: string[] = [];
    parry.cast(defender, defender, game);
    attacker.affects.addPassive({
      action: 'parry',
      initiator: attacker,
      onCastFail() {
        return true;
      },
      onAfterCastFailed() {
        events.push('initiator:failed');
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

    attack.cast(attacker, defender, game);

    expect(attacker.stats.val('hp')).toBe(100);
    expect(defender.stats.val('hp')).toBe(99);
    expect(events).toEqual([]);
    expect(
      game
        .getRoundResults()
        .filter((result) => !isSuccessResult(result) && result.action === attack.displayName),
    ).toHaveLength(0);
  });

  it('does not counter when parry fails', () => {
    const [attacker, defender] = game.players.players;
    attacker.stats.set('attributes.dex', 9999);
    defender.stats.set('attributes.dex', 1);
    parry.cast(defender, defender, game);

    attack.cast(attacker, defender, game);

    expect(attacker.stats.val('hp')).toBe(100);
    expect(defender.stats.val('hp')).toBe(99);
  });

  it('chains riposte counters until parry capacity runs out', () => {
    const [attacker, defender] = game.players.players;
    attacker.skills.parry = 6;
    attacker.stats.set('attributes.dex', 9999);
    defender.stats.set('attributes.dex', 10000);

    expect(attacker.affects.getEffectsByAction('riposte')).toHaveLength(1);
    expect(defender.affects.getEffectsByAction('riposte')).toHaveLength(1);
    parry.cast(attacker, attacker, game);
    parry.cast(defender, defender, game);

    attack.cast(attacker, defender, game);

    const results = game.getRoundResults();
    const attacks = results.filter((result) => result.action === attack.displayName);

    expect(attacks).toHaveLength(3);
    expect(attacks.map(isSuccessResult)).toEqual([false, false, true]);
    expect(attacks.map((result) => result.initiator)).toEqual([attacker, defender, attacker]);
    expect(
      attacks.map(
        (result) =>
          result.affects?.filter((affect) => affect.action === riposte.displayName).length ?? 0,
      ),
    ).toEqual([0, 1, 1]);
    expect(attacker.stats.val('hp')).toBe(100);
    expect(defender.stats.val('hp')).toBeLessThan(100);
    expect(attacker.proc).toBe(1);
    expect(defender.proc).toBe(1);
    expect(TestUtils.normalizeRoundHistory(results)).toMatchSnapshot();
  });

  it('counters from the actual rescuer when Help redirects the attack', async () => {
    game = await TestUtils.createGame([
      { weapon: { type: 'chop' } },
      {
        weapon: { type: 'chop' },
        skills: { help: 1, parry: 1 },
        passiveSkills: { riposte: 1 },
      },
      { weapon: { type: 'chop' } },
    ]);

    const [attacker, rescuer, ally] = game.players.players;
    for (const player of game.players.players) {
      player.proc = 1;
      player.stats.set('hp', 100);
      player.stats.set('base.hp', 100);
      player.stats.set('static.defence', 0);
      player.stats.set('resists.physical', 1);
    }

    attacker.stats.set('attributes.dex', 1);
    attacker.stats.set('hit.physical.min', 1);
    attacker.stats.set('hit.physical.max', 1);
    rescuer.stats.set('attributes.dex', 9999);
    rescuer.stats.set('hit.physical.min', 10);
    rescuer.stats.set('hit.physical.max', 10);
    rescuer.stats.set('en', 100);

    parry.cast(rescuer, rescuer, game);
    help.cast(rescuer, ally, game);
    attack.cast(attacker, ally, game);

    const results = game.getRoundResults();
    const counters = results.filter(
      (result) =>
        isSuccessResult(result) &&
        result.action === attack.displayName &&
        result.initiator === rescuer,
    );

    expect(ally.stats.val('hp')).toBe(100);
    expect(rescuer.stats.val('hp')).toBe(100);
    expect(attacker.stats.val('hp')).toBe(98);
    expect(counters).toHaveLength(1);
    expect(counters[0]).toMatchObject({ target: attacker, effect: 2 });
    expect(
      results.some(
        (result) =>
          isSuccessResult(result) &&
          result.action === attack.displayName &&
          result.initiator === ally,
      ),
    ).toBe(false);
  });

  it('is registered as a duelist passive', () => {
    expect(PassiveSkillService.getPassiveSkillById('riposte')).toMatchObject({
      name: 'riposte',
      branch: 'duelist',
      bonusCost: [10, 20, 30],
      effect: [20, 40, 60],
      classList: { w: 1 },
    });
  });

  it('records the original failure once before the counter attack', () => {
    const [attacker, defender] = game.players.players;
    parry.cast(defender, defender, game);

    attack.cast(attacker, defender, game);

    const results = game.getRoundResults();
    const attackResults = results.filter((result) => result.action === attack.displayName);
    const failed = results.findIndex(
      (result) => !isSuccessResult(result) && result.action === attack.displayName,
    );
    const counter = results.findIndex(
      (result) =>
        isSuccessResult(result) &&
        result.action === attack.displayName &&
        result.initiator === defender &&
        result.target === attacker,
    );

    expect(attackResults.filter((result) => !isSuccessResult(result))).toHaveLength(1);
    expect(failed).toBeGreaterThanOrEqual(0);
    expect(counter).toBeGreaterThan(failed);
  });

  it('logs a successful parry followed by the cloned counter attack', async () => {
    game = await TestUtils.createGame([
      { nickname: 'Нападающий', weapon: { type: 'chop' } },
      {
        nickname: 'Дуэлянт',
        weapon: { type: 'chop' },
        skills: { parry: 1 },
        passiveSkills: { riposte: 1 },
      },
    ]);

    const [attacker, defender] = game.players.players;
    for (const player of game.players.players) {
      player.proc = 1;
      player.stats.set('hp', 100);
      player.stats.set('base.hp', 100);
      player.stats.set('static.defence', 0);
      player.stats.set('resists.physical', 1);
    }

    attacker.stats.set('attributes.dex', 1);
    attacker.stats.set('hit.physical.min', 1);
    attacker.stats.set('hit.physical.max', 1);
    defender.stats.set('attributes.dex', 9999);
    defender.stats.set('hit.physical.min', 10);
    defender.stats.set('hit.physical.max', 10);

    parry.cast(defender, defender, game);
    attack.cast(attacker, defender, game);

    const counter = game
      .getRoundResults()
      .find(
        (result) =>
          isSuccessResult(result) &&
          result.action === attack.displayName &&
          result.initiator === defender,
      );

    expect(defender.stats.val('hp')).toBe(100);
    expect(attacker.stats.val('hp')).toBe(98);
    expect(
      counter?.affects?.filter((affect) => affect.action === riposte.displayName),
    ).toHaveLength(1);
    expect(TestUtils.normalizeRoundHistory(game.getRoundResults())).toMatchSnapshot();
  });
});
