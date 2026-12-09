import { afterEach, describe, expect, it, spyOn } from 'bun:test';
import { attack } from '@/arena/actions';
import { effectService } from '@/arena/EffectService';
import GameService from '@/arena/GameService';
import TestUtils from '@/utils/testUtils';

describe('sweepingBlow', () => {
  // Positive case: chop weapon, rank 3, chance rolls ≤10%
  it('should passively hit random enemy with chop weapon', async () => {
    const game = await TestUtils.createGame([
      { passiveSkills: { sweepingBlow: 3 }, weapon: { type: 'chop' } },
      { weapon: {} },
      { weapon: {} },
      { weapon: {} },
    ]);

    TestUtils.mockRandom(0.1); // deterministic trigger

    game.players.players[0].proc = 1;
    game.players.players[0].stats.set('hp', 1);

    attack.cast(game.players.players[0], game.players.players[1], game);

    const roundResults = TestUtils.normalizeRoundHistory(game.getRoundResults());
    expect(roundResults).toMatchSnapshot();
    expect(game.players.players[0].stats.val('exp')).toMatchSnapshot();
  });

  // Negative case: cut weapon (wrong type) should not trigger
  it('should not trigger with cut weapon (wrong weapon type)', async () => {
    const game = await TestUtils.createGame([
      { passiveSkills: { sweepingBlow: 3 }, weapon: { type: 'cut' } },
      { weapon: {} },
      { weapon: {} },
    ]);

    TestUtils.mockRandom(0.1); // deterministic: wrong weapon suppresses skill

    game.players.players[0].proc = 1;
    game.players.players[0].stats.set('hp', 1);

    attack.cast(game.players.players[0], game.players.players[1], game);

    const roundResults = TestUtils.normalizeRoundHistory(game.getRoundResults());
    expect(roundResults).not.toContain('Размашистый удар');
    expect(game.players.players[0].stats.val('exp')).toMatchSnapshot();
  });

  it('does not retrigger from its own raw splash using the same action', async () => {
    const game = await TestUtils.createGame([
      { passiveSkills: { sweepingBlow: 3 }, weapon: { type: 'chop' } },
      { weapon: {} },
      { weapon: {} },
      { weapon: {} },
    ]);

    TestUtils.mockRandom(0.1);

    game.players.players[0].proc = 1;
    game.players.players[0].stats.set('hp', 1);

    const rawDamage = spyOn(effectService, 'rawDamage');
    try {
      attack.cast(game.players.players[0], game.players.players[1], game);
      expect(rawDamage).toHaveBeenCalledTimes(1);
    } finally {
      rawDamage.mockRestore();
    }
  });

  it.each([0, -5])('still triggers when the target starts at %i HP', async (hp) => {
    const game = await TestUtils.createGame([
      { passiveSkills: { sweepingBlow: 3 }, weapon: { type: 'chop' } },
      { weapon: {} },
      { weapon: {} },
      { weapon: {} },
    ]);

    TestUtils.mockRandom(0.1);

    game.players.players[0].proc = 1;
    game.players.players[1].stats.set('hp', hp);

    attack.cast(game.players.players[0], game.players.players[1], game);

    const roundResults = TestUtils.normalizeRoundHistory(game.getRoundResults());
    expect(roundResults).toContain('Размашистый удар');
  });

  it('still triggers on zero computed damage against a living target', async () => {
    const game = await TestUtils.createGame([
      { passiveSkills: { sweepingBlow: 3 }, weapon: { type: 'chop' } },
      { weapon: {} },
      { weapon: {} },
      { weapon: {} },
    ]);

    TestUtils.mockRandom(0.1);

    game.players.players[0].proc = 0;
    game.players.players[1].stats.set('hp', 10);

    const rawDamage = spyOn(effectService, 'rawDamage');
    try {
      attack.cast(game.players.players[0], game.players.players[1], game);
      // One raw splash of zero; direct: false prevents the same-action recursion.
      expect(rawDamage).toHaveBeenCalledTimes(1);
      expect(rawDamage.mock.calls[0]?.[0].status.effect).toBe(0);
    } finally {
      rawDamage.mockRestore();
    }
  });

  it('prioritizes the actual target ally even when fallback RNG would pick another enemy', async () => {
    const [attacker, otherEnemy, targetAlly, target] = await Promise.all([
      TestUtils.createCharacter({
        nickname: 'Разрушитель',
        passiveSkills: { sweepingBlow: 3 },
        weapon: { type: 'chop' },
      }),
      TestUtils.createCharacter({ nickname: 'Посторонний', weapon: {} }),
      TestUtils.createCharacter({ nickname: 'Союзник', weapon: {} }),
      TestUtils.createCharacter({ nickname: 'Цель', weapon: {} }),
    ]);
    await TestUtils.createClan(target, { players: [targetAlly] });

    const game = new GameService([attacker.id, otherEnemy.id, targetAlly.id, target.id]);
    const [attackerPlayer, otherEnemyPlayer, targetAllyPlayer, targetPlayer] = game.players.players;

    TestUtils.mockRandom(0.15);
    for (const player of game.players.players) {
      player.proc = 1;
      player.stats.set('hp', 100);
    }

    attack.cast(attackerPlayer, targetPlayer, game);

    // With this RNG, the fallback enemy list would choose otherEnemy first.
    expect(targetAllyPlayer.stats.val('hp')).toBeLessThan(100);
    expect(otherEnemyPlayer.stats.val('hp')).toBe(100);
    expect(TestUtils.normalizeRoundHistory(game.getRoundResults())).toMatchSnapshot();
  });

  it('falls back to another enemy when the actual target has no teammate', async () => {
    const [attacker, firstEnemy, secondEnemy, target] = await Promise.all([
      TestUtils.createCharacter({
        nickname: 'Метатель',
        passiveSkills: { sweepingBlow: 3 },
        weapon: { type: 'chop' },
      }),
      TestUtils.createCharacter({ nickname: 'Первый враг', weapon: {} }),
      TestUtils.createCharacter({ nickname: 'Второй враг', weapon: {} }),
      TestUtils.createCharacter({ nickname: 'Одинокая цель', weapon: {} }),
    ]);

    const game = new GameService([attacker.id, firstEnemy.id, secondEnemy.id, target.id]);
    const [attackerPlayer, firstEnemyPlayer, secondEnemyPlayer, targetPlayer] =
      game.players.players;

    TestUtils.mockRandom(0.15);
    for (const player of game.players.players) {
      player.proc = 1;
      player.stats.set('hp', 100);
    }

    attack.cast(attackerPlayer, targetPlayer, game);

    expect(firstEnemyPlayer.stats.val('hp')).toBeLessThan(100);
    expect(secondEnemyPlayer.stats.val('hp')).toBe(100);
    expect(TestUtils.normalizeRoundHistory(game.getRoundResults())).toMatchSnapshot();
  });

  it('still triggers on a lethal positive hit', async () => {
    const game = await TestUtils.createGame([
      { passiveSkills: { sweepingBlow: 3 }, weapon: { type: 'chop' } },
      { weapon: {} },
      { weapon: {} },
      { weapon: {} },
    ]);

    TestUtils.mockRandom(0.1);

    game.players.players[0].proc = 1;
    game.players.players[1].stats.set('hp', 1);

    attack.cast(game.players.players[0], game.players.players[1], game);

    const roundResults = TestUtils.normalizeRoundHistory(game.getRoundResults());
    expect(roundResults).toContain('Размашистый удар');
  });
});

afterEach(() => {
  TestUtils.restoreRandom();
});
