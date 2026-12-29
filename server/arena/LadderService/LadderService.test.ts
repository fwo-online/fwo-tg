import { afterAll, afterEach, describe, expect, it, spyOn } from 'bun:test';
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
    class: CharacterClass.Warrior,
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

function makeResult(player: Player, overrides: Partial<GameResult> = {}): GameResult {
  return {
    player: player as unknown as GameResult['player'],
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
  const averagePerformanceSpy = spyOn(LadderModel, 'averagePerformance').mockResolvedValue({
    avgKills: 0,
    avgDamage: 0,
    avgHeal: 0,
    avgDamagePerRound: 0,
    avgHealPerRound: 0,
    avgKillsPerRound: 0,
  });
  const debugSpy = spyOn(console, 'debug').mockImplementation(() => {});
  const errorSpy = spyOn(console, 'error').mockImplementation(() => {});

  afterEach(() => {
    errorSpy.mockClear();
  });

  afterEach(() => {
    averagePerformanceSpy.mockClear();
    debugSpy.mockClear();
  });

  afterAll(() => {
    averagePerformanceSpy.mockRestore();
    debugSpy.mockRestore();
    errorSpy.mockRestore();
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

  it('skips players without a matching result instead of throwing', async () => {
    const present = makePlayer('present', 1000);
    const missing = makePlayer('missing', 1000);
    const service = makeService([present.player, missing.player]);

    const psrByPlayer = await service.setPSRForPlayers([
      makeResult(present.player, { winner: true }),
    ]);

    expect(Object.keys(psrByPlayer)).toEqual(['present']);
    expect(Number.isFinite(psrByPlayer.present)).toBe(true);
    expect(missing.addedPsr).toEqual([]);
  });

  it('saveGameStats persists computed PSR and does not log errors', async () => {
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

      expect(setPsrByPlayer.winner).toEqual([createdByPlayer.winner]);
      expect(setPsrByPlayer.loser).toEqual([createdByPlayer.loser]);
      expect(getCharacterSpy).toHaveBeenCalledTimes(2);
      expect(LadderService.cachedLadderList).toBeNull();
    } finally {
      createSpy.mockRestore();
      getCharacterSpy.mockRestore();
    }
  });
});
