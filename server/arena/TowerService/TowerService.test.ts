import { describe, expect, it, spyOn } from 'bun:test';
import {
  type Action,
  CharacterClass,
  getAvailableTargets,
  monstersClanName,
  OrderType,
  type Player,
  playersClanName,
} from '@fwo/shared';
import { keyBy } from 'es-toolkit';
import arena from '@/arena';
import { ActionService } from '@/arena/ActionService';
import GameService from '@/arena/GameService';
import TestUtils from '@/utils/testUtils';
import { TowerService } from './TowerService';

const makePlayer = (overrides: Partial<Player> & { id: string }): Player => ({
  owner: `owner-${overrides.id}`,
  name: `Player ${overrides.id}`,
  class: CharacterClass.Warrior,
  lvl: 5,
  alive: true,
  ...overrides,
});

const makeAction = (orderType: OrderType): Action => ({
  name: 'test',
  displayName: 'Test',
  orderType,
});

describe('getAvailableTargets', () => {
  const clanA = { id: 'clan-a', name: 'Путники', owner: '1', players: ['1', '2', '3'] };
  const clanB = { id: 'clan-b', name: 'Монстры', owner: '4', players: ['4'] };

  const clanPlayers: Record<string, Player> = {
    '1': makePlayer({ id: '1', clan: clanA }),
    '2': makePlayer({ id: '2', clan: clanA }),
    '3': makePlayer({ id: '3', clan: clanA, alive: false }),
    '4': makePlayer({ id: '4', clan: clanB }),
  };

  it('returns only alive clanmates excluding self for teamExceptSelf', () => {
    const targets = getAvailableTargets({
      action: makeAction(OrderType.TeamExceptSelf),
      players: clanPlayers,
      characterID: '1',
    });

    expect(targets.map((p) => p.id)).toEqual(['2']);
  });

  it('returns alive clanmates including self for team', () => {
    const targets = getAvailableTargets({
      action: makeAction(OrderType.Team),
      players: clanPlayers,
      characterID: '1',
    });

    expect(targets.map((p) => p.id)).toEqual(['1', '2']);
  });

  it('returns only alive enemies for enemy when in a clan', () => {
    const targets = getAvailableTargets({
      action: makeAction(OrderType.Enemy),
      players: clanPlayers,
      characterID: '1',
    });

    expect(targets.map((p) => p.id)).toEqual(['4']);
  });

  it('returns only self for self', () => {
    const targets = getAvailableTargets({
      action: makeAction(OrderType.Self),
      players: clanPlayers,
      characterID: '1',
    });

    expect(targets.map((p) => p.id)).toEqual(['1']);
  });

  it('handles players without a clan', () => {
    const soloPlayers: Record<string, Player> = {
      '1': makePlayer({ id: '1' }),
      '2': makePlayer({ id: '2' }),
    };

    expect(
      getAvailableTargets({
        action: makeAction(OrderType.TeamExceptSelf),
        players: soloPlayers,
        characterID: '1',
      }),
    ).toEqual([]);

    expect(
      getAvailableTargets({
        action: makeAction(OrderType.Team),
        players: soloPlayers,
        characterID: '1',
      }).map((p) => p.id),
    ).toEqual(['1']);

    expect(
      getAvailableTargets({
        action: makeAction(OrderType.Enemy),
        players: soloPlayers,
        characterID: '1',
      }).map((p) => p.id),
    ).toEqual(['2']);
  });
});

describe('TowerService help targeting and clans', () => {
  it('allows selecting another tower player for help without overwriting real character clans', async () => {
    const char1 = await TestUtils.createCharacter({ prof: CharacterClass.Warrior });
    const char2 = await TestUtils.createCharacter({ prof: CharacterClass.Archer });
    const realClan = await TestUtils.createClan(char1, { name: 'RealClan' });

    const game = new GameService([char1.id, char2.id]);
    const tower = new TowerService([char1.id, char2.id], 5);

    tower.createMonsters(game);
    tower.createPlayersClan(game);
    tower.createMonstersClan(game);

    // Real character clan must remain untouched
    expect(arena.characters[char1.id].clan?.id).toBe(realClan.id);
    expect(arena.characters[char1.id].clan?.name).toBe('RealClan');
    expect(arena.characters[char2.id].clan).toBeUndefined();

    // Battle players share the temporary tower clan
    const player1 = game.players.getById(char1.id);
    const player2 = game.players.getById(char2.id);
    const monster = game.players.botPlayers[0];

    if (!player1 || !player2 || !monster) {
      throw new Error('Expected tower players and monster to exist');
    }

    expect(player1.clan?.name).toBe(playersClanName);
    expect(player1.clan?.id).toBe(player2.clan?.id);
    expect(monster.clan?.name).toBe(monstersClanName);

    // Client target selection for help (TeamExceptSelf) selects only the alive tower ally
    const serializedPlayers = keyBy(
      game.players.players.map((p) => p.toObject()),
      ({ id }) => id,
    );
    const helpAction = ActionService.toObject('help');
    const available = getAvailableTargets({
      action: helpAction,
      players: serializedPlayers,
      characterID: char1.id,
    });

    expect(available.map((p) => p.id)).toEqual([char2.id]);

    // Server validation accepts help on tower ally and rejects self / monster
    const makeOrder = (target: string) => ({
      id: 'order-1',
      action: 'help' as const,
      initiator: char1.id,
      target,
      proc: 15,
    });

    expect(game.orders.isValidOrderType(makeOrder(char2.id), player1, player2)).toBe(true);
    expect(game.orders.isValidOrderType(makeOrder(char1.id), player1, player1)).toBe(false);
    expect(game.orders.isValidOrderType(makeOrder(monster.id), player1, monster)).toBe(false);
  });

  it('emits players event from startFight after assigning both tower clans', async () => {
    const char1 = await TestUtils.createCharacter({ prof: CharacterClass.Warrior });
    const char2 = await TestUtils.createCharacter({ prof: CharacterClass.Archer });

    const game = new GameService([char1.id, char2.id]);
    const tower = new TowerService([char1.id, char2.id], 5);

    const snapshots: Array<
      Array<{ id: string; isBot: boolean; clanName?: string; clanId?: string }>
    > = [];
    game.on('players', (players) => {
      snapshots.push(
        players.map((p) => ({
          id: p.id,
          isBot: p.isBot,
          clanName: p.clan?.name,
          clanId: p.clan?.id,
        })),
      );
    });

    const gameHelper = await import('@/helpers/gameHelper');
    const createTowerGameSpy = spyOn(gameHelper, 'createTowerGame').mockResolvedValueOnce(game);

    try {
      await tower.startFight(false);
    } finally {
      createTowerGameSpy.mockRestore();
    }

    expect(snapshots.length).toBeGreaterThanOrEqual(2);
    const lastSnapshot = snapshots[snapshots.length - 1];
    const nonBots = lastSnapshot.filter((p) => !p.isBot);
    const bots = lastSnapshot.filter((p) => p.isBot);

    expect(nonBots).toHaveLength(2);
    expect(bots.length).toBeGreaterThan(0);
    expect(nonBots.every((p) => p.clanName === playersClanName && Boolean(p.clanId))).toBe(true);
    expect(new Set(nonBots.map((p) => p.clanId)).size).toBe(1);
    expect(bots.every((p) => p.clanName === monstersClanName && Boolean(p.clanId))).toBe(true);
    expect(new Set(bots.map((p) => p.clanId)).size).toBe(1);
  });
});
