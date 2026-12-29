import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { CharacterClass } from '@fwo/shared';
import { engine } from '@/arena/EngineService';
import { bleeding } from '@/arena/effects';
import type GameService from '@/arena/GameService';
import { blessing } from '@/arena/magics/blessing';
import { frostTouch } from '@/arena/magics/frostTouch';
import secondLife from '@/arena/magics/secondLife';
import { nineLives } from '@/arena/passiveSkills/nineLives';
import TestUtils from '@/utils/testUtils';

describe('EngineService long effects on confirmed death', () => {
  beforeEach(() => {
    TestUtils.mockRandom(0.5);
  });

  afterEach(() => {
    TestUtils.restoreRandom();
  });

  function clearDefaultPassives(game: GameService) {
    for (const player of game.players.players) {
      player.affects.filterAffects(() => false);
    }
  }

  function finishRound(game: GameService) {
    game.sortDead();
    game.players.reset();
    game.orders.reset();
    game.round.count += 1;
  }

  it('removes long effects on confirmed corpse and stops ticking them in subsequent rounds', async () => {
    const game = await TestUtils.createGame([
      { prof: CharacterClass.Mage, magics: { frostTouch: 3 } },
      { prof: CharacterClass.Mage, magics: { frostTouch: 3 } },
      { prof: CharacterClass.Priest, magics: { blessing: 3 } },
    ]);
    clearDefaultPassives(game);

    const [mage, victim, priest] = game.players.players;
    mage.stats.set('mp', 100);
    mage.stats.set('spellLength', 5);
    victim.stats.set('mp', 100);
    victim.stats.set('spellLength', 5);
    priest.stats.set('mp', 100);
    priest.stats.set('spellLength', 5);

    // Round 1: mage and priest put long effects on victim, victim puts frostTouch on mage
    frostTouch.cast(mage, victim, game, { proc: 1 });
    blessing.cast(priest, victim, game, { proc: 1 });
    victim.affects.addLongEffect({
      action: bleeding.name,
      duration: 3,
      proc: 1,
      initiator: mage,
      onCast(g) {
        bleeding.cast(mage, victim, g, { duration: this.duration, proc: this.proc });
      },
    });
    frostTouch.cast(victim, mage, game, { proc: 1 });

    expect(victim.affects.affects.filter((a) => a.type === 'long-effect')).toHaveLength(3);
    expect(mage.affects.getEffectsByAction('frostTouch')).toHaveLength(1);

    // Victim drops below 0 HP and becomes a confirmed corpse at end of Round 1
    victim.stats.set('hp', -8);
    finishRound(game);

    expect(victim.alive).toBe(false);
    expect(victim.affects.affects.filter((a) => a.type === 'long-effect')).toHaveLength(0);
    expect(mage.affects.getEffectsByAction('frostTouch')).toHaveLength(1);

    const victimHpBeforeRound2 = victim.stats.val('hp');
    const mageHpBeforeRound2 = mage.stats.val('hp');

    // Round 2: engine runs stages with no new orders
    engine(game);

    const round2Results = game.getRoundResults();

    // Nothing should target the confirmed corpse in Round 2 (neither success nor CHANCE_FAIL)
    expect(round2Results.filter((item) => item.target.id === victim.id)).toHaveLength(0);
    expect(victim.stats.val('hp')).toBe(victimHpBeforeRound2);
    expect(mage.stats.val('exp')).toBe(0);
    expect(priest.stats.val('exp')).toBe(0);

    // Long effect cast by the dead player onto a still-alive target continues to tick
    const ticksOnMage = round2Results.filter(
      (item) => item.target.id === mage.id && item.initiator.id === victim.id,
    );
    expect(ticksOnMage).toHaveLength(1);
    expect(mage.stats.val('hp')).toBeLessThan(mageHpBeforeRound2);
  });

  it('keeps long effects if a player drops to <= 0 HP but is resurrected before end of round', async () => {
    const game = await TestUtils.createGame([
      { prof: CharacterClass.Mage, magics: { frostTouch: 3 } },
      { prof: CharacterClass.Priest, magics: { secondLife: 3 } },
    ]);
    clearDefaultPassives(game);

    const [mage, priest] = game.players.players;
    mage.stats.set('mp', 100);
    mage.stats.set('spellLength', 5);
    priest.stats.set('mp', 100);

    frostTouch.cast(mage, priest, game, { proc: 1 });
    priest.stats.set('hp', -5);
    secondLife.cast(priest, priest, game, { proc: 1 });

    expect(priest.stats.val('hp')).toBe(0.05);

    finishRound(game);

    expect(priest.alive).toBe(true);
    expect(priest.affects.getEffectsByAction('frostTouch')).toHaveLength(1);

    engine(game);

    const round2Results = game.getRoundResults();
    expect(round2Results.filter((item) => item.target.id === priest.id)).toHaveLength(1);
  });

  it('does not trigger nineLives on a confirmed corpse in subsequent rounds', async () => {
    const game = await TestUtils.createGame([
      { prof: CharacterClass.Warrior, passiveSkills: { nineLives: 1 } },
      { prof: CharacterClass.Warrior },
    ]);
    const [victim, killer] = game.players.players;
    victim.affects.filterAffects((affect) => affect.action === nineLives.name);

    const originalChance = nineLives.chance;
    try {
      // Round 1: victim dies and nineLives fails to trigger
      nineLives.chance = [0];
      victim.stats.set('hp', -5);
      victim.setKiller(killer, 'Атака');
      engine(game);
      finishRound(game);

      expect(victim.alive).toBe(false);
      expect(victim.getKiller()?.killer.id).toBe(killer.id);

      // Round 2: even with 100% chance, nineLives must not trigger on a confirmed corpse
      nineLives.chance = [100];
      engine(game);

      expect(victim.alive).toBe(false);
      expect(victim.stats.val('hp')).toBe(-5);
      expect(victim.getKiller()?.killer.id).toBe(killer.id);
      expect(game.getRoundResults()).toHaveLength(0);
    } finally {
      nineLives.chance = originalChance;
    }
  });
});
