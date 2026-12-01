import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { attack, protect } from '@/arena/actions';
import { hasReasonActionType, isSuccessResult } from '@/arena/Constuructors/utils';
import type GameService from '@/arena/GameService';
import MiscService from '@/arena/MiscService';
import { magicWall, magicWallEffect } from '@/arena/magics/magicWall';
import { fatesMiss } from '@/arena/passiveSkills/fatesMiss';
import { dodge } from '@/arena/skills/dodge';
import { shieldBlock } from '@/arena/skills/shieldBlock';
import TestUtils from '@/utils/testUtils';
import { vitalStrike } from './vitalStrike';

describe('vitalStrike', () => {
  let game: GameService;

  beforeEach(async () => {
    game = await TestUtils.createGame([
      { skills: { vitalStrike: 1 }, weapon: { type: 'cut' } },
      { skills: { dodge: 1 } },
      {},
    ]);
    for (const player of game.players.players) {
      player.affects.filterAffects(() => false);
      player.proc = 1;
      player.stats.set('hp', 100);
      player.stats.set('en', 100);
    }
    const [attacker] = game.players.players;
    attacker.stats.set('phys.attack', 15);
    attacker.stats.set('hit.physical.min', 20);
    attacker.stats.set('hit.physical.max', 20);
    attacker.stats.set('hit.fire.min', 8);
    attacker.stats.set('hit.fire.max', 8);
    TestUtils.mockRandom(0.5);
  });

  afterEach(() => {
    TestUtils.restoreRandom();
  });

  const prepareProtection = () => {
    const [, target] = game.players.players;
    target.affects.removeEffectsByAction('protect');
    target.stats.set('phys.defence', 10);
    protect.cast(target, target, game);
    const [protection] = target.affects.getEffectsByAction('protect');
    expect(protection.value).toBe(10);
    return protection;
  };

  it('rolls a collective protection once and wears each protector once when pierced', () => {
    const [attacker, target, secondProtector] = game.players.players;
    target.affects.removeEffectsByAction('protect');
    target.stats.set('phys.defence', 10);
    secondProtector.stats.set('phys.defence', 10);
    secondProtector.proc = 1;

    protect.cast(target, target, game);
    protect.cast(secondProtector, target, game);
    const protections = target.affects.getEffectsByAction('protect');
    expect(protections).toHaveLength(2);
    expect(protections.map(({ value }) => value)).toEqual([10, 10]);

    vitalStrike.cast(attacker, attacker, game);
    const protectChance = spyOn(protect, 'getProtectChance').mockReturnValue(100);
    const chanceSpy = spyOn(MiscService, 'chance');
    try {
      TestUtils.mockRandom(0.01);
      attack.cast(attacker, target, game);

      expect(protectChance).toHaveBeenCalledTimes(1);
      expect(chanceSpy.mock.calls.filter(([chance]) => chance === 100)).toHaveLength(1);
      expect(protections.map(({ value }) => value)).toEqual([5, 5]);
      expect(target.stats.val('hp')).toBe(72);
    } finally {
      protectChance.mockRestore();
      chanceSpy.mockRestore();
    }
  });

  it('blocks and wears protection normally without preparation', () => {
    const [attacker, target] = game.players.players;
    const protection = prepareProtection();

    attack.cast(attacker, target, game);

    expect(target.stats.val('hp')).toBe(100);
    expect(protection.value).toBe(5);
    expect(attacker.affects.getEffectsByAction('vitalStrike')).toHaveLength(0);
  });

  it('pierces active protection on a successful rank roll and keeps wear', () => {
    const [attacker, target] = game.players.players;
    const protection = prepareProtection();
    vitalStrike.cast(attacker, attacker, game);
    expect(attacker.affects.getEffectsByAction('vitalStrike')).toHaveLength(1);

    TestUtils.mockRandom(0.01);
    attack.cast(attacker, target, game);

    expect(target.stats.val('hp')).toBe(72);
    expect(protection.value).toBe(5);
    expect(attacker.affects.getEffectsByAction('vitalStrike')).toHaveLength(0);
    const record = attack.status.affects.find(({ action }) => action === vitalStrike.displayName);
    expect(record).toMatchObject({ actionType: 'passive', effect: 0 });
    expect(record?.msg).toBeTruthy();
    expect(TestUtils.normalizeRoundHistory(game.getRoundResults())).toMatchSnapshot();
  });

  it('spends preparation on a failed rank roll and still blocks', () => {
    const [attacker, target] = game.players.players;
    const protection = prepareProtection();
    vitalStrike.cast(attacker, attacker, game);

    TestUtils.mockRandom(0.5);
    attack.cast(attacker, target, game);

    expect(target.stats.val('hp')).toBe(100);
    expect(protection.value).toBe(5);
    expect(attacker.affects.getEffectsByAction('vitalStrike')).toHaveLength(0);
    expect(attack.status.affects.some(({ action }) => action === vitalStrike.displayName)).toBe(
      false,
    );
  });

  it('does not spend preparation on a miss', () => {
    const [attacker, target] = game.players.players;
    vitalStrike.cast(attacker, attacker, game);
    fatesMiss.createContext(attacker, attacker, game);
    fatesMiss.run();

    TestUtils.mockRandom(0.01);
    attack.cast(attacker, target, game);

    const miss = game.getRoundResults().at(-1);
    expect(miss && !isSuccessResult(miss) && miss.reason).toMatchObject({ actionType: 'miss' });
    expect(target.stats.val('hp')).toBe(100);
    expect(attacker.affects.getEffectsByAction('vitalStrike')).toHaveLength(1);
  });

  it('does not spend preparation on dodge', () => {
    const [attacker, target] = game.players.players;
    vitalStrike.cast(attacker, attacker, game);
    dodge.cast(target, target, game);
    TestUtils.mockRandom(0.01);

    attack.cast(attacker, target, game);

    expect(target.stats.val('hp')).toBe(100);
    expect(attacker.affects.getEffectsByAction('vitalStrike')).toHaveLength(1);
  });

  it('pierces Magic Wall receive-side protection', () => {
    const [attacker, target] = game.players.players;
    target.stats.set('phys.defence', 10);
    target.affects.addLongEffect({
      action: magicWall.name,
      initiator: target,
      value: 10,
      duration: 1,
      onBeforeDamageRecieve(ctx, action) {
        magicWallEffect.onBeforeDamageRecieve(ctx, action);
      },
    });
    const [protection] = target.affects.getEffectsByAction(magicWall.name);
    vitalStrike.cast(attacker, attacker, game);

    TestUtils.mockRandom(0.01);
    attack.cast(attacker, target, game);

    expect(target.stats.val('hp')).toBe(72);
    expect(protection.value).toBe(5);
    expect(attacker.affects.getEffectsByAction('vitalStrike')).toHaveLength(0);
  });

  it('continues to later defenses after piercing Magic Wall once', () => {
    const [attacker, target] = game.players.players;
    target.stats.set('phys.defence', 10);
    target.affects.addLongEffect({
      action: magicWall.name,
      initiator: target,
      value: 10,
      duration: 1,
      onBeforeDamageRecieve(ctx, action) {
        magicWallEffect.onBeforeDamageRecieve(ctx, action);
      },
    });
    const [protection] = target.affects.getEffectsByAction(magicWall.name);

    target.affects.addEffect({
      action: shieldBlock.name,
      initiator: target,
      value: 100,
      onBeforeDamageRecieve(ctx, action, affect) {
        shieldBlock.onBeforeDamageRecieve(ctx, action, affect);
      },
    });

    attacker.skills.vitalStrike = 2;
    vitalStrike.cast(attacker, attacker, game);

    const wallSpy = spyOn(magicWallEffect, 'onBeforeDamageRecieve');
    const shieldSpy = spyOn(shieldBlock, 'onBeforeDamageRecieve');
    const rankSpy = spyOn(vitalStrike, 'getChance');
    const chanceSpy = spyOn(MiscService, 'chance');
    try {
      TestUtils.mockRandom(0.15);
      // Wall blocks first (61), then the rank-2 pierce roll is 16 of 20.
      expect(MiscService.rndm('1d100')).toBe(16);
      attack.cast(attacker, target, game);

      expect(wallSpy).toHaveBeenCalledTimes(1);
      expect(shieldSpy).toHaveBeenCalledTimes(1);
      expect(rankSpy).toHaveBeenCalledTimes(1);
      expect(rankSpy).toHaveReturnedWith(20);
      const chanceArgs = chanceSpy.mock.calls.map(([chance]) => chance);
      expect(chanceArgs).toEqual([61, 20]);
      expect(chanceArgs.filter((chance) => chance === 20)).toHaveLength(1);
      expect(protection.value).toBe(5);
      expect(target.stats.val('hp')).toBe(100);
      expect(attacker.affects.getEffectsByAction('vitalStrike')).toHaveLength(0);

      const fail = game.getRoundResults().at(-1);
      expect(fail && !isSuccessResult(fail) && fail.reason).toMatchObject({
        actionType: 'skill',
        action: shieldBlock.displayName,
      });
      expect(TestUtils.normalizeRoundHistory(game.getRoundResults())).toMatchSnapshot();
    } finally {
      wallSpy.mockRestore();
      shieldSpy.mockRestore();
      rankSpy.mockRestore();
      chanceSpy.mockRestore();
    }
  });

  it('continues past a countered dodge to the later shield block', () => {
    const [attacker, target] = game.players.players;

    // Deterministic generic counter: handled receiver errors cancel only that
    // defence check and the loop must continue to the next one.
    attacker.affects.addEffect({
      action: attack.name,
      initiator: attacker,
      onCastFail(_ctx, _action, reason) {
        return hasReasonActionType(reason, 'dodge');
      },
    });
    target.affects.addEffect({
      action: dodge.name,
      initiator: target,
      value: 100,
      onBeforeDamageRecieve(ctx, action) {
        dodge.onBeforeDamageRecieve(ctx, action, 100);
      },
    });
    target.affects.addEffect({
      action: shieldBlock.name,
      initiator: target,
      value: 100,
      onBeforeDamageRecieve(ctx, action, affect) {
        shieldBlock.onBeforeDamageRecieve(ctx, action, affect);
      },
    });

    const dodgeSpy = spyOn(dodge, 'onBeforeDamageRecieve');
    const shieldSpy = spyOn(shieldBlock, 'onBeforeDamageRecieve');
    try {
      TestUtils.mockRandom(0.15);
      attack.cast(attacker, target, game);

      expect(dodgeSpy).toHaveBeenCalledTimes(1);
      expect(shieldSpy).toHaveBeenCalledTimes(1);
      expect(target.stats.val('hp')).toBe(100);
      const fail = game.getRoundResults().at(-1);
      expect(fail && !isSuccessResult(fail) && fail.reason).toMatchObject({
        actionType: 'skill',
        action: shieldBlock.displayName,
      });
    } finally {
      dodgeSpy.mockRestore();
      shieldSpy.mockRestore();
    }
  });

  it('does not spend preparation on a ranged attack', async () => {
    const rangedGame = await TestUtils.createGame([
      { skills: { vitalStrike: 1 }, weapon: { type: 'range' } },
      {},
      {},
    ]);
    const [attacker, target] = rangedGame.players.players;
    for (const player of rangedGame.players.players) {
      player.affects.filterAffects(() => false);
      player.proc = 1;
      player.stats.set('hp', 100);
      player.stats.set('en', 100);
    }
    attacker.stats.set('phys.attack', 15);
    target.stats.set('phys.defence', 10);
    protect.cast(target, target, rangedGame);
    vitalStrike.cast(attacker, attacker, rangedGame);

    TestUtils.mockRandom(0.01);
    attack.cast(attacker, target, rangedGame);

    expect(target.stats.val('hp')).toBe(100);
    expect(attacker.affects.getEffectsByAction('vitalStrike')).toHaveLength(1);
  });

  it('exposes ranked chance, does not stack, and expires at round end', () => {
    const [attacker] = game.players.players;
    expect(vitalStrike.chance).toEqual([10, 20, 25]);

    attacker.skills.vitalStrike = 1;
    expect(vitalStrike.getChance(attacker)).toBe(10);
    attacker.skills.vitalStrike = 2;
    expect(vitalStrike.getChance(attacker)).toBe(20);
    attacker.skills.vitalStrike = 3;
    expect(vitalStrike.getChance(attacker)).toBe(25);

    vitalStrike.cast(attacker, attacker, game);
    vitalStrike.cast(attacker, attacker, game);
    expect(attacker.affects.getEffectsByAction('vitalStrike')).toHaveLength(1);

    attacker.affects.refresh();
    expect(attacker.affects.getEffectsByAction('vitalStrike')).toHaveLength(0);
  });
});
