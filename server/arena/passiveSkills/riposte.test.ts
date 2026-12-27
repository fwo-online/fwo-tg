import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { attack } from '@/arena/actions';
import { isSuccessResult } from '@/arena/Constuructors/utils';
import { effectService } from '@/arena/EffectService';
import type GameService from '@/arena/GameService';
import PassiveSkillService from '@/arena/PassiveSkillService';
import { dodge } from '@/arena/skills/dodge';
import { parry } from '@/arena/skills/parry';
import TestUtils from '@/utils/testUtils';
import { riposte } from './riposte';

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

  it('counterattacks at 20/40/60% proc without mutating the previous proc', () => {
    const [attacker, defender] = game.players.players;
    parry.cast(defender, defender, game, { proc: 1 });
    const previousProc = defender.proc;

    for (const [rank, expectedDamage] of [
      [1, 2],
      [2, 4],
      [3, 6],
    ] as const) {
      defender.passiveSkills.riposte = rank;
      attacker.stats.set('hp', 100);

      attack.cast(attacker, defender, game, { proc: 1 });

      expect(attacker.stats.val('hp')).toBe(100 - expectedDamage);
      expect(defender.stats.val('hp')).toBe(100);
      expect(defender.proc).toBe(previousProc);
    }
  });

  it('does not counter a dodge or other non-parry prevention', async () => {
    game = await TestUtils.createGame([
      { weapon: { type: 'chop' } },
      { weapon: { type: 'chop' }, skills: { dodge: 1 }, passiveSkills: { riposte: 1 } },
    ]);
    const [attacker, defender] = game.players.players;
    for (const player of game.players.players) {
      player.stats.set('hp', 100);
      player.stats.set('base.hp', 100);
      player.stats.set('static.defence', 0);
      player.stats.set('resists.physical', 1);
    }
    attacker.stats.set('attributes.dex', 1);
    defender.stats.set('attributes.dex', 9999);
    defender.stats.set('en', 100);

    expect(defender.affects.getEffectsByAction('riposte')).toHaveLength(1);

    dodge.cast(defender, defender, game, { proc: 1 });
    attack.cast(attacker, defender, game, { proc: 1 });

    expect(attacker.stats.val('hp')).toBe(100);
    expect(defender.stats.val('hp')).toBe(100);
  });

  it('does not counter or notify when the parry is cancelled by onCastFail', () => {
    const [attacker, defender] = game.players.players;
    const events: string[] = [];
    parry.cast(defender, defender, game, { proc: 1 });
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

    attack.cast(attacker, defender, game, { proc: 1 });

    expect(attacker.stats.val('hp')).toBe(100);
    expect(defender.stats.val('hp')).toBe(99);
    expect(events).toEqual([]);
    expect(
      game
        .getRoundResults()
        .filter((result) => !isSuccessResult(result) && result.action === attack.displayName),
    ).toHaveLength(0);
  });

  it('does not trigger a false riposte from nested damage parried during onDamageReceived', () => {
    const [attacker, defender] = game.players.players;
    attacker.stats.set('attributes.dex', 9999);
    defender.stats.set('attributes.dex', 1);

    parry.cast(attacker, attacker, game, { proc: 1 });

    const events: string[] = [];
    defender.affects.addPassive({
      action: 'parry',
      initiator: defender,
      onAfterCastPrevented() {
        events.push('defender:prevented');
      },
    });
    defender.affects.addEffect({
      action: 'lightShield',
      initiator: defender,
      onDamageReceived(ctx) {
        const nestedCtx = attack.createContext(defender, ctx.initiator, game, { proc: 1 });
        nestedCtx.status.effect = 10;
        effectService.damage(nestedCtx);
      },
    });

    attack.cast(attacker, defender, game, { proc: 1 });

    expect(events).toEqual([]);
    expect(attacker.stats.val('hp')).toBe(100);
    const falseCounters = game
      .getRoundResults()
      .filter(
        (result) =>
          isSuccessResult(result) &&
          result.action === attack.displayName &&
          result.initiator === defender,
      );
    expect(falseCounters).toHaveLength(0);
  });

  it('does not counter when parry fails', () => {
    const [attacker, defender] = game.players.players;
    attacker.stats.set('attributes.dex', 9999);
    defender.stats.set('attributes.dex', 1);
    parry.cast(defender, defender, game, { proc: 1 });

    attack.cast(attacker, defender, game, { proc: 1 });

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
    parry.cast(attacker, attacker, game, { proc: 1 });
    parry.cast(defender, defender, game, { proc: 1 });
    const attackerProc = attacker.proc;
    const defenderProc = defender.proc;

    attack.cast(attacker, defender, game, { proc: 1 });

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
    expect(attacker.proc).toBe(attackerProc);
    expect(defender.proc).toBe(defenderProc);
    expect(TestUtils.normalizeRoundHistory(results)).toMatchSnapshot();
  });

  it('records the original failure once before the counter attack', () => {
    const [attacker, defender] = game.players.players;
    parry.cast(defender, defender, game, { proc: 1 });

    attack.cast(attacker, defender, game, { proc: 1 });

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

  it('logs a successful parry followed by the counter attack', async () => {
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

    parry.cast(defender, defender, game, { proc: 1 });
    attack.cast(attacker, defender, game, { proc: 1 });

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

  it('is registered as a duelist passive', () => {
    const data = PassiveSkillService.getPassiveSkillById('riposte');
    expect(data).toMatchObject({
      name: 'riposte',
      displayName: '🛡️ Контрудар',
      branches: ['duelist'],
      bonusCost: [10, 20, 30],
      effect: [20, 40, 60],
      chance: [100, 100, 100],
      classList: { w: 1 },
    });
    expect(data).not.toHaveProperty('branch');
  });
});
