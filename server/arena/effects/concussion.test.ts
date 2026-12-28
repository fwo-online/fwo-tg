import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { engine } from '@/arena/EngineService';
import type GameService from '@/arena/GameService';
import { curse, dispel, exorcism, magicDefense, silence } from '@/arena/magics';
import type { Player } from '@/arena/PlayersService';
import { floatNumber } from '@/utils/floatNumber';
import TestUtils from '@/utils/testUtils';
import { concussion } from './concussion';

describe('concussion', () => {
  let game: GameService;
  let basePhys: number;
  let baseMagic: number;

  beforeEach(async () => {
    game = await TestUtils.createGame([{ weapon: { type: 'stun' } }, { weapon: { type: 'stun' } }]);
    const [, target] = game.players.players;
    for (const player of game.players.players) {
      player.affects.filterAffects(() => false);
      player.stats.set('hp', 100);
    }
    basePhys = target.stats.val('phys.attack');
    baseMagic = target.stats.val('magic.attack');
    target.stats.set('phys.attack', 100);
    target.stats.set('magic.attack', 100);
    TestUtils.mockRandom();
  });

  afterEach(() => TestUtils.restoreRandom());

  function nextRound() {
    game.round.count++;
    game.players.reset();
    game.orders.reset();
  }

  function affectedPlayerAttacks() {
    const [source, target] = game.players.players;
    target.stats.set('hit.physical.min', 10);
    target.stats.set('hit.physical.max', 10);
    game.orders.ordersList.push({
      id: 'concussion-attack',
      action: 'attack',
      initiator: target.id,
      target: source.id,
      proc: 100,
    });
    expect(engine(game)).toBe(game);
  }

  function addConcussion(initiator: Player, target: Player) {
    target.affects.addLongEffect({
      action: concussion.name,
      initiator,
      value: 10,
      duration: 2,
      onCast(game, affect) {
        concussion.cast(initiator, target, game, {
          duration: affect.type === 'long-effect' ? affect.duration : undefined,
          proc: affect.proc,
          value: affect.value,
        });
      },
    });
    const affect = target.affects.getEffectsByAction(concussion.name).at(-1);
    affect?.onCast?.(game, affect);
  }

  it('reduces both attacks for two rounds and then restores them', () => {
    const [initiator, target] = game.players.players;

    addConcussion(initiator, target);
    expect(target.stats.val('phys.attack')).toBe(90);
    expect(target.stats.val('magic.attack')).toBe(90);
    expect(TestUtils.normalizeRoundHistory(game.getRoundResults())).toMatchSnapshot();

    nextRound();
    affectedPlayerAttacks();
    expect(target.stats.val('phys.attack')).toBeCloseTo(basePhys * 0.9, 2);
    expect(target.stats.val('magic.attack')).toBeCloseTo(baseMagic * 0.9, 2);
    expect(target.affects.getEffectsByAction('concussion')).toHaveLength(1);
    expect(target.affects.getEffectsByAction('concussion')[0]).toMatchObject({
      type: 'long-effect',
      duration: 1,
    });
    expect(TestUtils.normalizeRoundHistory(game.getRoundResults())).toMatchSnapshot();

    nextRound();
    expect(target.affects.getEffectsByAction('concussion')).toHaveLength(0);
    expect(target.stats.val('phys.attack')).toBe(basePhys);
    expect(target.stats.val('magic.attack')).toBe(baseMagic);
  });

  function cleansedPlayerAttacks(cleanser: typeof dispel | typeof exorcism, orderId: string) {
    const [initiator, target] = game.players.players;
    const chanceSpy = spyOn(cleanser, 'getChance').mockReturnValue(100);
    try {
      nextRound();
      initiator.stats.set('mp', 100);
      target.stats.set('hit.physical.min', 10);
      target.stats.set('hit.physical.max', 10);
      game.orders.ordersList.push(
        {
          id: `${orderId}-cast`,
          action: cleanser.name,
          initiator: initiator.id,
          target: target.id,
          proc: 100,
        },
        {
          id: `${orderId}-attack`,
          action: 'attack',
          initiator: target.id,
          target: initiator.id,
          proc: 100,
        },
      );

      expect(engine(game)).toBe(game);
    } finally {
      chanceSpy.mockRestore();
    }
  }

  it('is removed by dispel in the next round and does not reduce attack', () => {
    const [initiator, target] = game.players.players;
    addConcussion(initiator, target);
    expect(target.stats.val('phys.attack')).toBe(90);
    expect(target.stats.val('magic.attack')).toBe(90);

    cleansedPlayerAttacks(dispel, 'concussion-dispel');

    expect(target.affects.getEffectsByAction('concussion')).toHaveLength(0);
    expect(target.stats.val('phys.attack')).toBe(basePhys);
    expect(target.stats.val('magic.attack')).toBe(baseMagic);
  });

  it('is removed by exorcism in the next round and does not reduce attack', () => {
    const [initiator, target] = game.players.players;
    addConcussion(initiator, target);
    expect(target.stats.val('phys.attack')).toBe(90);
    expect(target.stats.val('magic.attack')).toBe(90);

    cleansedPlayerAttacks(exorcism, 'concussion-exorcism');

    expect(target.affects.getEffectsByAction('concussion')).toHaveLength(0);
    expect(target.stats.val('phys.attack')).toBe(basePhys);
    expect(target.stats.val('magic.attack')).toBe(baseMagic);
  });

  function addCurseLongEffect(initiator: Player, target: Player) {
    target.affects.addLongEffect({
      action: curse.name,
      initiator,
      duration: 2,
    });
  }

  it('removes concussion together with another long-effect magic by dispel', () => {
    const [initiator, target] = game.players.players;
    addConcussion(initiator, target);
    addCurseLongEffect(initiator, target);
    expect(target.affects.getEffectsByAction(curse.name)).toHaveLength(1);

    cleansedPlayerAttacks(dispel, 'concussion-dispel-curse');

    expect(target.affects.getEffectsByAction(concussion.name)).toHaveLength(0);
    expect(target.affects.getEffectsByAction(curse.name)).toHaveLength(0);
    expect(target.stats.val('phys.attack')).toBe(basePhys);
    expect(target.stats.val('magic.attack')).toBe(baseMagic);
  });

  it('removes concussion together with another long-effect magic by exorcism', () => {
    const [initiator, target] = game.players.players;
    addConcussion(initiator, target);
    addCurseLongEffect(initiator, target);
    expect(target.affects.getEffectsByAction(curse.name)).toHaveLength(1);

    cleansedPlayerAttacks(exorcism, 'concussion-exorcism-curse');

    expect(target.affects.getEffectsByAction(concussion.name)).toHaveLength(0);
    expect(target.affects.getEffectsByAction(curse.name)).toHaveLength(0);
    expect(target.stats.val('phys.attack')).toBe(basePhys);
    expect(target.stats.val('magic.attack')).toBe(baseMagic);
  });

  // Ожидаемое ограничение (TODO: исправить в будущем): silence и magicDefense идут до
  // стадии concussion, поэтому во втором раунде видят непенальтизированный magic.attack.
  it('computes magicDefense from unpenalized magic.attack before the concussion stage', () => {
    const [initiator, target] = game.players.players;
    addConcussion(initiator, target);

    nextRound();
    target.magics.magicDefense = 1;
    target.stats.set('mp', 100);
    target.stats.set('magic.defence', 0);
    game.orders.ordersList.push({
      id: 'concussion-magic-defense',
      action: 'magicDefense',
      initiator: target.id,
      target: target.id,
      proc: 100,
    });

    expect(engine(game)).toBe(game);

    const baseEffect = 6.5; // 1d4+4 at Math.random() = 0.5
    const expectedEffect = floatNumber(baseEffect * (1 + 0.01 * baseMagic));
    const penalizedEffect = floatNumber(baseEffect * (1 + 0.01 * floatNumber(baseMagic * 0.9)));

    expect(magicDefense.name).toBe('magicDefense');
    expect(target.stats.val('magic.defence')).toBe(expectedEffect);
    expect(expectedEffect).not.toBe(penalizedEffect);
    expect(target.stats.val('magic.attack')).toBe(floatNumber(baseMagic * 0.9));
  });

  it('lets silence see base magic.attack before the concussion stage in the next round', () => {
    const [initiator, target] = game.players.players;
    addConcussion(initiator, target);

    nextRound();
    target.magics.silence = 1;
    target.stats.set('mp', 100);

    let seenMagicAttack: number | undefined;
    const originalGetChance = silence.getChance;
    const chanceSpy = spyOn(silence, 'getChance').mockImplementation((ctx) => {
      seenMagicAttack = ctx.initiator.stats.val('magic.attack');
      return originalGetChance.call(silence, ctx);
    });

    try {
      game.orders.ordersList.push({
        id: 'concussion-silence',
        action: 'silence',
        initiator: target.id,
        target: initiator.id,
        proc: 100,
      });

      expect(engine(game)).toBe(game);
    } finally {
      chanceSpy.mockRestore();
    }

    expect(seenMagicAttack).toBe(baseMagic);
    expect(seenMagicAttack).not.toBe(floatNumber(baseMagic * 0.9));
  });

  it('allows repeated applications with separate long effects and clears both after two rounds', () => {
    const [initiator, target] = game.players.players;

    addConcussion(initiator, target);
    expect(target.stats.val('phys.attack')).toBe(90);
    expect(target.stats.val('magic.attack')).toBe(90);

    addConcussion(initiator, target);
    expect(target.stats.val('phys.attack')).toBe(81);
    expect(target.stats.val('magic.attack')).toBe(81);

    nextRound();
    affectedPlayerAttacks();
    expect(target.stats.val('phys.attack')).toBeCloseTo(basePhys * 0.81, 2);
    expect(target.stats.val('magic.attack')).toBeCloseTo(baseMagic * 0.81, 2);
    expect(target.affects.getEffectsByAction('concussion')).toHaveLength(2);
    expect(TestUtils.normalizeRoundHistory(game.getRoundResults())).toMatchSnapshot();

    nextRound();
    expect(target.affects.getEffectsByAction('concussion')).toHaveLength(0);
    expect(target.stats.val('phys.attack')).toBe(basePhys);
    expect(target.stats.val('magic.attack')).toBe(baseMagic);
  });
});
