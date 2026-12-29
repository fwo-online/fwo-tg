import { beforeEach, describe, expect, it } from 'bun:test';
import { reservedClanName } from '@fwo/shared';
import { times } from 'es-toolkit/compat';
import type { Char } from '@/models/character';
import type { Clan } from '@/models/clan';
import TestUtils from '@/utils/testUtils';
import Player from './PlayerService';
import PlayersService from './PlayersService';

// npm t server/arena/PlayersService/PlayersService.test.ts

describe('PlayerService', () => {
  let chars: Char[];
  let players: PlayersService;
  let clans: Clan[] = [];

  beforeEach(async () => {
    chars = await Promise.all(times(9, () => TestUtils.createCharacter({})));

    clans = await Promise.all([
      await TestUtils.createClan(chars[0], { players: [chars[1], chars[2]] }),
      await TestUtils.createClan(chars[3], { players: [chars[4]] }),
      await TestUtils.createClan(chars[5]),
    ]);

    players = new PlayersService(chars.map(({ id }) => id));
  });

  it('should get random alive', () => {
    expect(players.getRandomAlive()).toBeInstanceOf(Player);
  });

  it('should filter by dead/alive players', () => {
    expect(players.alivePlayers).toHaveLength(chars.length);
    expect(players.deadPlayers).toHaveLength(0);
  });

  it('should participate by clan', () => {
    const { [reservedClanName]: withoutClan, ...withClan } = players.groupByClan();

    expect(withoutClan).toHaveLength(3);
    expect(withClan).toMatchObject({
      [clans[0].name]: [{ id: chars[0].id }, { id: chars[1].id }, { id: chars[2].id }],
      [clans[1].name]: [{ id: chars[3].id }, { id: chars[4].id }],
      [clans[2].name]: [{ id: chars[5].id }],
    });
  });

  it('should participate alive by clan', () => {
    players.players[7].setDead();
    players.players[5].setDead();
    players.players[3].setDead();
    players.players[1].setDead();

    const { [reservedClanName]: withoutClan, ...withClan } = players.groupByClan(
      players.alivePlayers,
    );

    expect(withoutClan).toHaveLength(2);
    expect(withClan).toMatchObject({
      [clans[0].name]: [{ id: chars[0].id }, { id: chars[2].id }],
      [clans[1].name]: [{ id: chars[4].id }],
    });
  });

  it('should reset stats', () => {
    const player = players.getRandomAlive();
    player.setProc(10);
    player.stats.set('exp', 10);

    expect(player.proc).toBe(10);
    expect(player.stats.val('exp')).toBe(10);

    players.reset();
    expect(player.proc).toBe(100);
    expect(player.stats.val('exp')).toBe(0);
  });

  it('should kill player', () => {
    const player = players.getRandomAlive();
    player.stats.set('hp', 0);
    expect(players.sortDead()).toMatchObject([player]);

    expect(players.alivePlayers).toHaveLength(8);
    expect(players.deadPlayers).toHaveLength(1);
  });

  it('should remove long effects from confirmed dead player while keeping passives and effects on alive players', () => {
    const [victim, caster] = players.alivePlayers;

    victim.affects.addLongEffect({
      action: 'frostTouch',
      initiator: caster,
      duration: 5,
      proc: 1,
    });
    victim.affects.addLongEffect({
      action: 'blessing',
      initiator: caster,
      duration: 3,
      proc: 1,
    });
    victim.affects.addPassive({
      action: 'nineLives',
      initiator: victim,
      value: 0,
    });
    caster.affects.addLongEffect({
      action: 'frostTouch',
      initiator: victim,
      duration: 4,
      proc: 1,
    });

    victim.stats.set('hp', -5);
    expect(players.sortDead()).toMatchObject([victim]);

    expect(victim.alive).toBe(false);
    expect(victim.affects.getEffectsByAction('frostTouch')).toHaveLength(0);
    expect(victim.affects.getEffectsByAction('blessing')).toHaveLength(0);
    expect(victim.affects.affects.some((affect) => affect.type === 'long-effect')).toBe(false);
    expect(victim.affects.getEffectsByAction('nineLives')).toHaveLength(1);
    expect(caster.affects.getEffectsByAction('frostTouch')).toHaveLength(1);
  });

  it('should get kills', () => {
    const killer = players.alivePlayers[0];
    players.alivePlayers[1].setKiller(killer, 'Атака');
    players.alivePlayers[4].setKiller(killer, 'Атака');
    players.alivePlayers[6].setKiller(killer, 'Атака');

    expect(players.getKills(killer.id)).toHaveLength(3);
  });
});
