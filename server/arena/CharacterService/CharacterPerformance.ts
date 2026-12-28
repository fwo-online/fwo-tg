import type { GameResult } from '@fwo/shared';
import type { UpdateQuery } from 'mongoose';
import type { CharacterService } from '@/arena/CharacterService/CharacterService';
import type { Char } from '@/models/character';
import { LadderModel } from '@/models/ladder';

export class CharacterPerformance {
  character: CharacterService;
  private charObj: Char;

  constructor(character: CharacterService) {
    this.character = character;
    this.charObj = character.charObj;
  }

  get psr() {
    return this.charObj.psr;
  }

  get statistics() {
    return structuredClone(this.charObj.statistics);
  }

  async setPsr(psr: number) {
    await this.character.persistUpdate({ $set: { psr: Math.max(0, psr) } });
  }

  async addGameStat(performance: GameResult, psr?: number) {
    const inc: Record<string, number> = { 'statistics.games': 1 };

    if (!performance.alive) {
      inc['statistics.death'] = 1;
    }

    if (performance.kills) {
      inc['statistics.kills'] = performance.kills;
    }

    if (performance.winner) {
      inc['statistics.wins'] = 1;
    }

    if (performance.damage) {
      inc['statistics.damage'] = performance.damage;
    }

    if (performance.heal) {
      inc['statistics.heal'] = performance.heal;
    }

    const update: Record<string, unknown> = { $inc: inc };
    if (psr !== undefined) {
      update.$set = { psr: Math.max(0, psr) };
    }

    await this.character.persistUpdate(update as UpdateQuery<Char>);
  }

  async addGameRun() {
    const newPsr = Math.max(0, this.charObj.psr - 15);
    await this.character.persistUpdate({
      $inc: { 'statistics.games': 1, 'statistics.runs': 1 },
      $set: { psr: newPsr },
    } as UpdateQuery<Char>);
  }

  async addStat(key: keyof Char['statistics'], amount = 1) {
    await this.character.persistUpdate({
      $inc: { [`statistics.${key}`]: amount },
    } as UpdateQuery<Char>);
  }

  async getAveragePerformance() {
    return await LadderModel.averagePerformance(this.psr, this.charObj.prof);
  }
}
