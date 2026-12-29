import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { CharacterClass, type GameResult } from '@fwo/shared';
import { CharacterService } from '@/arena/CharacterService';
import type GameService from '@/arena/GameService';
import type { Player } from '@/arena/PlayersService';
import { LadderModel } from '@/models/ladder';
import { LadderService } from './LadderService';

function makePlayer(id: string, psr: number) {
  const addedPsr: number[] = [];
  const player = {
    id,
    prof: CharacterClass.Warrior,
    psr,
    stats: {
      addPsr: (value: number) => {
        addedPsr.push(value);
      },
    },
  };

  return {
    player: player as unknown as Player,
    addedPsr,
  };
}

function makeResultPlayer(
  player: Player,
  overrides: Partial<GameResult['player']> = {},
): GameResult['player'] {
  return {
    id: player.id,
    owner: `owner-${player.id}`,
    name: player.id,
    class: CharacterClass.Warrior,
    lvl: 1,
    alive: true,
    isBot: false,
    ...overrides,
  };
}

function makeResult(player: Player, overrides: Partial<GameResult> = {}): GameResult {
  return {
    player: makeResultPlayer(player),
    exp: 0,
    winner: false,
    alive: true,
    kills: 0,
    damage: 0,
    heal: 0,
    ...overrides,
  };
}

function makeService(nonBotPlayers: Player[]) {
  const players = {
    nonBotPlayers,
    getById: (id: string) => nonBotPlayers.find((player) => player.id === id),
  };

  return new LadderService({
    players,
    round: { count: 5 },
  } as unknown as GameService);
}

describe('LadderService', () => {
  let averagePerformanceSpy: ReturnType<typeof spyOn>;
  let debugSpy: ReturnType<typeof spyOn>;
  let errorSpy: ReturnType<typeof spyOn>;

  beforeEach(() => {
    averagePerformanceSpy = spyOn(LadderModel, 'averagePerformance').mockResolvedValue({
      avgKills: 0,
      avgDamage: 0,
      avgHeal: 0,
      avgDamagePerRound: 0,
      avgHealPerRound: 0,
      avgKillsPerRound: 0,
    });
    debugSpy = spyOn(console, 'debug').mockImplementation(() => {});
    errorSpy = spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    averagePerformanceSpy.mockRestore();
    debugSpy.mockRestore();
    errorSpy.mockRestore();
    LadderService.cachedLadderList = null;
  });

  it('computes PSR from results without player.performance', async () => {
    const winner = makePlayer('winner', 1000);
    const loser = makePlayer('loser', 1000);
    const service = makeService([winner.player, loser.player]);

    const psrByPlayer = await service.setPSRForPlayers([
      makeResult(winner.player, { winner: true }),
      makeResult(loser.player, { winner: false }),
    ]);

    expect(Object.keys(psrByPlayer).sort()).toEqual(['loser', 'winner']);
    expect(Number.isFinite(psrByPlayer.winner)).toBe(true);
    expect(Number.isFinite(psrByPlayer.loser)).toBe(true);
    expect(psrByPlayer.winner).toBeGreaterThan(psrByPlayer.loser);
    expect(winner.addedPsr).toEqual([psrByPlayer.winner]);
    expect(loser.addedPsr).toEqual([psrByPlayer.loser]);
  });

  it('applies class averages penalty for zero kills, damage and heal', async () => {
    const player = makePlayer('player', 1000);
    const service = makeService([player.player]);
    averagePerformanceSpy.mockResolvedValue({
      avgKills: 10,
      avgDamage: 150,
      avgHeal: 25,
      avgKillsPerRound: 2,
      avgDamagePerRound: 30,
      avgHealPerRound: 5,
    });

    const zeroPsr = await service.calculatePSR(
      1000,
      CharacterClass.Warrior,
      makeResult(player.player, { winner: true }),
      1,
    );
    const activePsr = await service.calculatePSR(
      1000,
      CharacterClass.Warrior,
      makeResult(player.player, { winner: true, kills: 5, damage: 150, heal: 25 }),
      1,
    );

    expect(zeroPsr).toBeLessThan(1000);
    expect(activePsr).toBeGreaterThan(zeroPsr);
  });

  it('skips players without a matching result and computes winners ratio over matched players', async () => {
    const present = makePlayer('present', 1000);
    const missing = makePlayer('missing', 1000);
    const service = makeService([present.player, missing.player]);
    const calculatePSRSpy = spyOn(service, 'calculatePSR').mockImplementation(
      async (_playerPSR, _prof, _performance, winnersRatio) => winnersRatio * 100,
    );

    try {
      const psrByPlayer = await service.setPSRForPlayers([
        makeResult(present.player, { winner: true }),
      ]);

      expect(Object.keys(psrByPlayer)).toEqual(['present']);
      expect(psrByPlayer.present).toBe(100);
      expect(missing.addedPsr).toEqual([]);
    } finally {
      calculatePSRSpy.mockRestore();
    }
  });

  it('returns an empty map when no non-bot player has a matching result', async () => {
    const ghost = makePlayer('ghost', 1000);
    const stranger = makePlayer('stranger', 1000);
    const service = makeService([ghost.player]);
    const emptyService = makeService([]);

    expect(await service.setPSRForPlayers([])).toEqual({});
    expect(await service.setPSRForPlayers([makeResult(stranger.player)])).toEqual({});
    expect(await emptyService.setPSRForPlayers([makeResult(stranger.player)])).toEqual({});
    expect(ghost.addedPsr).toEqual([]);
  });

  it('handles a draw where every result has winner false', async () => {
    const first = makePlayer('first', 1000);
    const second = makePlayer('second', 1000);
    const service = makeService([first.player, second.player]);

    const psrByPlayer = await service.setPSRForPlayers([
      makeResult(first.player, { winner: false }),
      makeResult(second.player, { winner: false }),
    ]);

    expect(Object.keys(psrByPlayer).sort()).toEqual(['first', 'second']);
    expect(Number.isFinite(psrByPlayer.first)).toBe(true);
    expect(Number.isFinite(psrByPlayer.second)).toBe(true);
    expect(psrByPlayer.first).toBeGreaterThanOrEqual(0);
    expect(psrByPlayer.second).toBeGreaterThanOrEqual(0);
    expect(psrByPlayer.first).toBe(psrByPlayer.second);
  });

  it('saveGameStats persists computed PSR and resets cached ladder list', async () => {
    const winner = makePlayer('winner', 1000);
    const loser = makePlayer('loser', 1000);
    const service = makeService([winner.player, loser.player]);

    const createSpy = spyOn(LadderModel, 'create').mockResolvedValue([] as never);
    const setPsrByPlayer: Record<string, number[]> = { winner: [], loser: [] };
    const getCharacterSpy = spyOn(CharacterService, 'getCharacterById').mockImplementation(
      async (id: string) =>
        ({
          performance: {
            setPsr: async (psr: number) => {
              setPsrByPlayer[id].push(psr);
            },
          },
        }) as unknown as CharacterService,
    );

    try {
      const results = [
        makeResult(winner.player, { winner: true }),
        makeResult(loser.player, { winner: false }),
      ];
      LadderService.cachedLadderList = [];

      await service.saveGameStats(results);

      expect(errorSpy).not.toHaveBeenCalled();
      expect(createSpy).toHaveBeenCalledTimes(1);

      const created = createSpy.mock.calls[0][0] as Array<{
        player: string;
        prof: CharacterClass;
        psr: number;
      }>;
      const createdByPlayer = Object.fromEntries(created.map((row) => [row.player, row.psr]));

      expect(createdByPlayer.winner).toBe(winner.addedPsr[0]);
      expect(createdByPlayer.loser).toBe(loser.addedPsr[0]);
      expect(Number.isFinite(createdByPlayer.winner)).toBe(true);
      expect(Number.isFinite(createdByPlayer.loser)).toBe(true);
      expect(created.map((row) => [row.player, row.prof])).toEqual([
        ['winner', CharacterClass.Warrior],
        ['loser', CharacterClass.Warrior],
      ]);
      expect(created.map((row) => row.prof)).toEqual(results.map((result) => result.player.class));

      expect(setPsrByPlayer.winner).toEqual([createdByPlayer.winner]);
      expect(setPsrByPlayer.loser).toEqual([createdByPlayer.loser]);
      expect(getCharacterSpy).toHaveBeenCalledTimes(2);
      expect(LadderService.cachedLadderList).toBeNull();
    } finally {
      createSpy.mockRestore();
      getCharacterSpy.mockRestore();
    }
  });

  it('saveGameStats skips results without a calculated PSR', async () => {
    const present = makePlayer('present', 1000);
    const stranger = makePlayer('stranger', 1000);
    const service = makeService([present.player]);

    const createSpy = spyOn(LadderModel, 'create').mockResolvedValue([] as never);
    const setPsrByPlayer: Record<string, number[]> = { present: [], stranger: [] };
    const getCharacterSpy = spyOn(CharacterService, 'getCharacterById').mockImplementation(
      async (id: string) =>
        ({
          performance: {
            setPsr: async (psr: number) => {
              setPsrByPlayer[id]?.push(psr);
            },
          },
        }) as unknown as CharacterService,
    );

    try {
      const results = [
        makeResult(present.player, { winner: true }),
        makeResult(stranger.player, { winner: false }),
      ];

      await service.saveGameStats(results);

      expect(errorSpy).not.toHaveBeenCalled();
      expect(createSpy).toHaveBeenCalledTimes(1);

      const created = createSpy.mock.calls[0][0] as Array<{
        player: string;
        prof: CharacterClass;
        psr: number;
      }>;

      expect(created).toHaveLength(1);
      expect(created[0].player).toBe('present');
      expect(created[0].psr).toBe(present.addedPsr[0]);
      expect(getCharacterSpy).toHaveBeenCalledTimes(1);
      expect(getCharacterSpy).toHaveBeenCalledWith('present');
      expect(setPsrByPlayer.present).toEqual([created[0].psr]);
      expect(setPsrByPlayer.stranger).toEqual([]);
      expect(stranger.addedPsr).toEqual([]);
    } finally {
      createSpy.mockRestore();
      getCharacterSpy.mockRestore();
    }
  });

  it('saveGameStats does not create ladder entries when no result has a PSR', async () => {
    const present = makePlayer('present', 1000);
    const stranger = makePlayer('stranger', 1000);
    const service = makeService([present.player]);

    const createSpy = spyOn(LadderModel, 'create').mockResolvedValue([] as never);
    const getCharacterSpy = spyOn(CharacterService, 'getCharacterById').mockResolvedValue(
      {} as unknown as CharacterService,
    );

    try {
      LadderService.cachedLadderList = [];

      await service.saveGameStats([makeResult(stranger.player)]);

      expect(errorSpy).not.toHaveBeenCalled();
      expect(createSpy).not.toHaveBeenCalled();
      expect(getCharacterSpy).not.toHaveBeenCalled();
      expect(present.addedPsr).toEqual([]);
      expect(stranger.addedPsr).toEqual([]);
      expect(LadderService.cachedLadderList).toBeNull();
    } finally {
      createSpy.mockRestore();
      getCharacterSpy.mockRestore();
    }
  });
});
