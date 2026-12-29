import type { CharacterClass, CharacterPublic, GameResult } from '@fwo/shared';
import { keyBy, sumBy } from 'es-toolkit';
import { getCharactersByPSR } from '@/api/character';
import { CharacterService } from '@/arena/CharacterService';
import { toPublicObject } from '@/arena/CharacterService/utils/toPublicObject';
import type GameService from '@/arena/GameService';
import type PlayersService from '@/arena/PlayersService';
import type { Player } from '@/arena/PlayersService';
import type { RoundService } from '@/arena/RoundService';
import { LadderModel } from '@/models/ladder';

export class LadderService {
  players: PlayersService;
  round: RoundService;
  gamePSR: number;
  static cachedLadderList: CharacterPublic[] | null = null;

  constructor(game: GameService) {
    this.players = game.players;
    this.round = game.round;
    this.gamePSR = this.calculateGamePSR(game.players.nonBotPlayers);
  }

  static async getLadderList() {
    if (this.cachedLadderList) {
      return this.cachedLadderList;
    }

    const characters = await getCharactersByPSR();
    const ladderList = characters.map(toPublicObject);
    this.cachedLadderList = ladderList;

    return ladderList;
  }

  calculateGamePSR(players: Player[]): number {
    const totalMMR = sumBy(players, (player) => player.psr);
    return Math.max(Math.round(totalMMR / players.length), 1);
  }

  async calculatePSR(
    playerPSR: number,
    prof: CharacterClass,
    performance: GameResult,
    winnersRatio: number,
  ): Promise<number> {
    const { avgDamagePerRound, avgKillsPerRound, avgHealPerRound } =
      await LadderModel.averagePerformance(playerPSR, prof);
    const rounds = this.round.count;

    let basePSR = performance.winner ? (1 / winnersRatio) * 7.5 : -(winnersRatio * 20);
    if (performance.winner) {
      basePSR += 2.5;
    } else {
      basePSR -= 2.5;
    }

    if (performance.kills) {
      basePSR += performance.kills / rounds - avgKillsPerRound;
    }

    if (performance.damage) {
      basePSR += (performance.damage / rounds - avgDamagePerRound) * 0.33;
    }

    if (performance.heal) {
      basePSR += (performance.heal / rounds - avgHealPerRound) * 0.33;
    }

    if (!performance.alive) {
      basePSR = Math.min(basePSR, -10);
    }

    if (performance.winner) {
      basePSR *= Math.exp((1 - playerPSR / this.gamePSR) * 3);
    } else {
      basePSR *= Math.exp((1 - this.gamePSR / playerPSR) * 3);
    }

    basePSR *= Math.max(1 - Math.exp((rounds - 1) * 0.33) / 10, 0.3);
    basePSR = Math.min(Math.max(basePSR, -50), 50);

    console.debug(
      'player PSR::',
      Math.round(playerPSR),
      'base PSR::',
      Math.round(basePSR),
      'game PSR::',
      Math.round(this.gamePSR),
    );
    return Math.max(Math.round(playerPSR + basePSR), 0);
  }

  async setPSRForPlayers(results: GameResult[]): Promise<Record<string, number>> {
    const resultsByPlayer = keyBy(results, ({ player }) => player.id);
    const matchedPlayers = this.players.nonBotPlayers.filter(
      (player) => resultsByPlayer[player.id] !== undefined,
    );

    if (matchedPlayers.length === 0) {
      return {};
    }

    const winnersCount = sumBy(matchedPlayers, (player) =>
      resultsByPlayer[player.id]?.winner ? 1 : 0,
    );
    const winnersRatio = winnersCount / matchedPlayers.length;
    const psrByPlayer: Record<string, number> = {};

    await Promise.all(
      matchedPlayers.map(async (player) => {
        const result = resultsByPlayer[player.id];
        if (!result) {
          return;
        }

        const psr = await this.calculatePSR(
          Math.max(player.psr, 1),
          player.prof,
          result,
          winnersRatio,
        );
        player.stats.addPsr(psr);
        psrByPlayer[player.id] = psr;
      }),
    );

    return psrByPlayer;
  }

  async saveGameStats(results: GameResult[]): Promise<void> {
    try {
      const psrByPlayer = await this.setPSRForPlayers(results);
      const ratedResults = results.filter((result) => psrByPlayer[result.player.id] !== undefined);

      if (ratedResults.length > 0) {
        await LadderModel.create(
          ratedResults.map((result) => ({
            player: result.player.id,
            prof: result.player.class,
            psr: psrByPlayer[result.player.id],
            winner: result.winner,
            alive: result.alive,
            kills: result.kills,
            damage: result.damage,
            heal: result.heal,
            rounds: this.round.count,
          })),
        );
      }

      await Promise.all(
        ratedResults.map(async (result) => {
          const psr = psrByPlayer[result.player.id];
          if (psr === undefined) {
            return;
          }

          const character = await CharacterService.getCharacterById(result.player.id);
          await character.performance.setPsr(psr);
        }),
      );

      LadderService.cachedLadderList = null;
    } catch (e) {
      console.error('saveGameStats error:: ', e);
    }
  }
}
