import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { attack } from '@/arena/actions';
import type GameService from '@/arena/GameService';
import fireBall from '@/arena/magics/fireBall';
import { glitch } from '@/arena/magics/glitch';
import { sleep } from '@/arena/magics/sleep';
import { huntersMark } from '@/arena/passiveSkills/huntersMark';
import TestUtils from '@/utils/testUtils';
import { help } from './help';
import { parry } from './parry';

// npm t server/arena/skills/help.test.ts

describe('help', () => {
  let game: GameService;

  beforeEach(async () => {
    game = await TestUtils.createGame([
      { skills: { help: 1, parry: 3 } },
      { skills: { help: 2 } },
      { weapon: {}, magics: { sleep: 3, fireBall: 3 } },
      { skills: { help: 3 }, magics: { glitch: 3 } },
    ]);

    TestUtils.mockRandom();
    for (const player of game.players.players) {
      player.proc = 1;
      player.stats.set('hp', 100);
      player.stats.set('en', 100);
      player.stats.set('static.defence', 0);
    }
    const enemy = game.players.players[2];
    enemy.stats.set('hit.physical.min', 10);
    enemy.stats.set('hit.physical.max', 10);
  });

  afterEach(() => {
    TestUtils.restoreRandom();
  });

  it('should intercept damage intended for ally', () => {
    const [tank, ally, enemy] = game.players.players;
    help.cast(tank, ally, game, { proc: 1 });
    attack.cast(enemy, ally, game, { proc: 1 });

    expect(ally.stats.val('hp')).toBe(100);
    expect(tank.stats.val('hp')).toBe(90);

    const history = TestUtils.normalizeRoundHistory(game.getRoundResults());
    expect(history).toContain('прикрыл');
    expect(history).toContain('перехватил атаку по');
    expect(history).toMatchSnapshot();
  });

  it('should use the rescuer resistances', () => {
    const [tank, ally, enemy] = game.players.players;
    tank.stats.set('resists.physical', 0.5);
    ally.stats.set('resists.physical', 0.1);

    help.cast(tank, ally, game, { proc: 1 });
    attack.cast(enemy, ally, game, { proc: 1 });

    expect(tank.stats.val('hp')).toBe(95);
    expect(ally.stats.val('hp')).toBe(100);
    expect(TestUtils.normalizeRoundHistory(game.getRoundResults())).toMatchSnapshot();
  });

  it('should replace an existing rescue with the new caster', () => {
    const [tank, ally, enemy, second] = game.players.players;
    help.cast(tank, ally, game, { proc: 1 });
    help.cast(second, ally, game, { proc: 1 });

    const effects = ally.affects.getEffectsByAction('help');
    expect(effects).toHaveLength(1);
    expect(effects[0].initiator).toBe(second);

    attack.cast(enemy, ally, game, { proc: 1 });

    expect(second.stats.val('hp')).toBe(90);
    expect(tank.stats.val('hp')).toBe(100);
    expect(ally.stats.val('hp')).toBe(100);
    expect(TestUtils.normalizeRoundHistory(game.getRoundResults())).toMatchSnapshot();
  });

  it('should not intercept magic damage', () => {
    const [tank, ally, enemy] = game.players.players;
    enemy.stats.set('mp', 99);
    enemy.stats.set('magic.attack', 100);

    help.cast(tank, ally, game, { proc: 1 });
    fireBall.cast(enemy, ally, game, { proc: 1 });

    expect(ally.stats.val('hp')).toBeLessThan(100);
    expect(tank.stats.val('hp')).toBe(100);

    const history = TestUtils.normalizeRoundHistory(game.getRoundResults());
    expect(history).not.toContain('перехватил атаку по');
    expect(history).toMatchSnapshot();
  });

  it('should pass damage to the last rescuer in a chain', () => {
    const [tank, ally, enemy, second] = game.players.players;
    help.cast(tank, ally, game, { proc: 1 });
    help.cast(second, tank, game, { proc: 1 });

    attack.cast(enemy, ally, game, { proc: 1 });

    expect(second.stats.val('hp')).toBe(90);
    expect(tank.stats.val('hp')).toBe(100);
    expect(ally.stats.val('hp')).toBe(100);
    expect(TestUtils.normalizeRoundHistory(game.getRoundResults())).toMatchSnapshot();
  });

  it('should terminate mutual protection without infinite loop', () => {
    const [tank, ally, enemy] = game.players.players;
    help.cast(tank, ally, game, { proc: 1 });
    help.cast(ally, tank, game, { proc: 1 });

    attack.cast(enemy, ally, game, { proc: 1 });

    expect(ally.stats.val('hp')).toBe(90);
    expect(tank.stats.val('hp')).toBe(100);
    expect(TestUtils.normalizeRoundHistory(game.getRoundResults())).toMatchSnapshot();
  });

  it('should let the rescuer parry the redirected attack', () => {
    const [tank, ally, enemy] = game.players.players;
    tank.stats.set('attributes.dex', 9999);

    parry.cast(tank, tank, game, { proc: 1 });
    help.cast(tank, ally, game, { proc: 1 });
    attack.cast(enemy, ally, game, { proc: 1 });

    expect(tank.stats.val('hp')).toBe(100);
    expect(ally.stats.val('hp')).toBe(100);

    const history = TestUtils.normalizeRoundHistory(game.getRoundResults());
    expect(history).toContain('Парирование');
    expect(history).toMatchSnapshot();
  });

  it('should let the rescuer parry an attack redirected by glitch to the protected ally', () => {
    const [tank, ally, enemy, caster] = game.players.players;
    caster.stats.set('mp', 99);
    caster.stats.set('magic.attack', 100);
    tank.stats.set('attributes.dex', 9999);

    parry.cast(tank, tank, game, { proc: 1 });
    help.cast(tank, ally, game, { proc: 1 });
    glitch.cast(caster, enemy, game, { proc: 1 });

    const randomTarget = spyOn(game.players, 'getRandomAlive').mockReturnValue(ally);
    try {
      attack.cast(enemy, caster, game, { proc: 1 });

      expect(tank.stats.val('hp')).toBe(100);
      expect(ally.stats.val('hp')).toBe(100);
      expect(caster.stats.val('hp')).toBe(100);

      const history = TestUtils.normalizeRoundHistory(game.getRoundResults());
      expect(history).toContain('Парирование');
      expect(history).toContain('перехватил атаку по');
      expect(history).toMatchSnapshot();
    } finally {
      randomTarget.mockRestore();
    }
  });

  it('should wake the sleeping rescuer hit by an intercepted attack', () => {
    const [tank, ally, enemy] = game.players.players;
    enemy.stats.set('mp', 99);
    enemy.stats.set('magic.attack', 100);

    help.cast(tank, ally, game, { proc: 1 });
    sleep.cast(enemy, tank, game, { proc: 1 });
    sleep.cast(enemy, ally, game, { proc: 1 });

    expect(tank.affects.getEffectsByAction('asleep')).toHaveLength(1);
    expect(ally.affects.getEffectsByAction('asleep')).toHaveLength(1);

    attack.cast(enemy, ally, game, { proc: 1 });

    expect(tank.stats.val('hp')).toBe(90);
    expect(ally.stats.val('hp')).toBe(100);
    expect(tank.affects.getEffectsByAction('asleep')).toHaveLength(0);
    expect(ally.affects.getEffectsByAction('asleep')).toHaveLength(1);
    expect(TestUtils.normalizeRoundHistory(game.getRoundResults())).toMatchSnapshot();
  });

  it('should apply huntersMark to the rescuer hit by an intercepted attack', async () => {
    game = await TestUtils.createGame([
      { skills: { help: 1 } },
      {},
      { passiveSkills: { huntersMark: 3 }, weapon: { type: 'range' } },
    ]);

    const [tank, ally, enemy] = game.players.players;
    for (const player of game.players.players) {
      player.proc = 1;
      player.stats.set('hp', 100);
      player.stats.set('en', 100);
      player.stats.set('static.defence', 0);
    }
    enemy.stats.set('hit.physical.min', 10);
    enemy.stats.set('hit.physical.max', 10);

    help.cast(tank, ally, game, { proc: 1 });
    attack.cast(enemy, ally, game, { proc: 1 });

    expect(tank.stats.val('hp')).toBe(90);
    expect(ally.stats.val('hp')).toBe(100);

    const marks = tank.affects.getEffectsByAction(huntersMark.name);
    expect(marks).toHaveLength(1);
    expect(marks[0].initiator).toBe(enemy);
    expect(marks[0].value).toBe(30);
    expect(ally.affects.getEffectsByAction(huntersMark.name)).toHaveLength(0);
    expect(TestUtils.normalizeRoundHistory(game.getRoundResults())).toMatchSnapshot();
  });

  it('should attribute lethal redirected damage to the attacker', () => {
    const [tank, ally, enemy] = game.players.players;
    tank.stats.set('hp', 5);

    help.cast(tank, ally, game, { proc: 1 });
    attack.cast(enemy, ally, game, { proc: 1 });

    expect(tank.getKiller()?.killer).toBe(enemy);
    expect(ally.getKiller()).toBeUndefined();
    expect(ally.stats.val('hp')).toBe(100);
    expect(TestUtils.normalizeRoundHistory(game.getRoundResults())).toMatchSnapshot();
  });

  it('should expire at the end of the round', () => {
    const [tank, ally, enemy] = game.players.players;
    help.cast(tank, ally, game, { proc: 1 });

    expect(ally.affects.getEffectsByAction('help')).toHaveLength(1);
    ally.affects.refresh();
    expect(ally.affects.getEffectsByAction('help')).toHaveLength(0);

    attack.cast(enemy, ally, game, { proc: 1 });

    expect(ally.stats.val('hp')).toBe(90);
    expect(tank.stats.val('hp')).toBe(100);
    expect(TestUtils.normalizeRoundHistory(game.getRoundResults())).toMatchSnapshot();
  });
});
