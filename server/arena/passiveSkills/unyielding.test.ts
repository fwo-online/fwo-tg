import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { CharacterClass, EffectType, ItemWear } from '@fwo/shared';
import arena from '@/arena';
import { attack } from '@/arena/actions';
import { effectService } from '@/arena/EffectService';
import { bleeding } from '@/arena/effects';
import type GameService from '@/arena/GameService';
import MiscService from '@/arena/MiscService';
import magicArrow from '@/arena/magics/magicArrow';
import PassiveSkillService from '@/arena/PassiveSkillService';
import { PlayerOffHand } from '@/arena/PlayersService/PlayerOffHand';
import { help } from '@/arena/skills/help';
import { shieldBlock } from '@/arena/skills/shieldBlock';
import TestUtils from '@/utils/testUtils';
import { criticalStrike } from './criticalStrike';
import { unyielding } from './unyielding';

describe('unyielding', () => {
  let game: GameService;
  let roll: ReturnType<typeof spyOn<typeof MiscService, 'rndm'>>;

  beforeEach(async () => {
    game = await TestUtils.createGame([
      { prof: CharacterClass.Archer, weapon: { type: 'range' } },
      { passiveSkills: { unyielding: 2 }, skills: { shieldBlock: 1 } },
      { skills: { help: 1 } },
    ]);
    for (const player of game.players.players) {
      player.affects.filterAffects((affect) => affect.action === 'unyielding');
      player.stats.set('en', 50);
      player.proc = 1;
    }
    const [attacker] = game.players.players;
    attacker.stats.set('hit.physical.min', 1);
    attacker.stats.set('hit.physical.max', 1);
    TestUtils.mockRandom();
    roll = spyOn(MiscService, 'rndm').mockReturnValue(1);
  });

  afterEach(() => {
    roll.mockRestore();
    TestUtils.restoreRandom();
  });

  function damage(
    action: typeof attack | typeof magicArrow | typeof bleeding,
    amount: number,
    raw = false,
  ) {
    const [attacker, defender] = game.players.players;
    const local = action.cloneAction();
    if ('duration' in local) {
      local.duration = 1;
    }
    const ctx = local.createContext(attacker, defender, game);
    ctx.status.setEffectPart(local.effectType ?? EffectType.Physical, amount);
    if (raw) {
      effectService.rawDamage(ctx, local);
    } else {
      effectService.damage(ctx, local);
    }
    local.calculateExp();
    local.next(ctx);
    return ctx;
  }

  it('checks the strict 30% boundary before each hit using the defender rank', () => {
    const [attacker, defender] = game.players.players;
    const maxHp = defender.stats.val('base.hp');
    const characterBefore = JSON.stringify(arena.characters[defender.id].toObject());
    defender.stats.set('hp', maxHp * 0.3);
    expect(PassiveSkillService.getPassiveSkillById('unyielding').effect[1]).toBe(20);

    attack.cast(attacker, defender, game);
    expect(attack.status.effect).toBe(1);
    expect(defender.stats.val('hp')).toBeCloseTo(maxHp * 0.3 - 1, 2);
    attack.cast(attacker, defender, game);
    expect(attack.status.effect).toBe(0.8);
    expect(defender.stats.val('hp')).toBeCloseTo(maxHp * 0.3 - 1.8, 2);
    expect(defender.stats.val('base.hp')).toBe(maxHp);
    expect(JSON.stringify(arena.characters[defender.id].toObject())).toBe(characterBefore);
    expect(TestUtils.normalizeRoundHistory(game.getRoundResults())).toMatchSnapshot();
  });

  it('records its reduction on a successful zero-damage hit', () => {
    const [, defender] = game.players.players;
    defender.stats.set('hp', defender.stats.val('base.hp') * 0.25);

    const ctx = damage(attack, 0);

    expect(ctx.status.effect).toBe(0);
    expect(
      ctx.status.affects.find(({ action }) => action === unyielding.displayName),
    ).toMatchObject({ effect: 20 });
  });

  it('reduces magic, raw splash and DoT while raw still bypasses shields and redirection', async () => {
    const [, defender, rescuer] = game.players.players;
    const hp = defender.stats.val('base.hp') * 0.25;
    defender.stats.set('hp', hp);
    expect(damage(magicArrow, 1).status.effect).toBe(0.8);

    const shield = await TestUtils.createItem({
      type: 'shield',
      wear: ItemWear.OffHand,
      phys: { defence: 10 },
    });
    defender.offHand = new PlayerOffHand(shield);
    shieldBlock.cast(defender, defender, game);
    help.cast(rescuer, defender, game);
    const rescuerHp = rescuer.stats.val('hp');
    expect(damage(attack, 1, true).status.effect).toBe(0.8);
    expect(rescuer.stats.val('hp')).toBe(rescuerHp);
    expect(damage(bleeding, 0.25).status.effect).toBe(0.2);
    expect(defender.stats.val('hp')).toBeCloseTo(hp - 1.8, 2);
    expect(TestUtils.normalizeRoundHistory(game.getRoundResults())).toMatchSnapshot();
  });

  it('multiplies reductions without losing resisted critical damage parts', () => {
    const [attacker, defender] = game.players.players;
    defender.stats.set('hp', defender.stats.val('base.hp') * 0.25);
    defender.stats.set('resists.physical', 0.5);
    attacker.stats.set('hit.fire.min', 1);
    attacker.stats.set('hit.fire.max', 1);
    attacker.passiveSkills.criticalStrike = 1;
    criticalStrike.cast(attacker);
    defender.affects.addEffect({
      action: 'protect',
      initiator: defender,
      onBeforeTakeDamage(ctx) {
        ctx.status.mulEffect(0.5);
      },
    });

    attack.cast(attacker, defender, game);
    expect(attack.status.effectParts).toEqual({ physical: 0.4, fire: 0.4 });
    expect(attack.status.effect).toBe(0.8);
    expect(TestUtils.normalizeRoundHistory(game.getRoundResults())).toMatchSnapshot();
  });
});
