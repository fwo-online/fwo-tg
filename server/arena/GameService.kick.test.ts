import { afterEach, describe, expect, it, spyOn } from 'bun:test';
import arena from '@/arena';
import GameService, { type GameOptions } from '@/arena/GameService';
import { leaveGame } from '@/server/ws/game';
import TestUtils from '@/utils/testUtils';

const gameId = 'test-game-id';
const createdCharacterIds: string[] = [];

const createTestCharacter = async () => {
  const char = await TestUtils.createCharacter();
  createdCharacterIds.push(char.id);

  return { char, character: arena.characters[char.id] };
};

const setupGame = async (options?: GameOptions) => {
  const { char, character } = await createTestCharacter();
  const game = new GameService([char.id], options);
  game.info = { id: gameId, players: [char.id] } as GameService['info'];
  arena.games[gameId] = game;
  character.gameId = gameId;

  return { char, character, game };
};

describe('GameService practice exit', () => {
  afterEach(() => {
    delete arena.games[gameId];
    createdCharacterIds.forEach((id) => delete arena.characters[id]);
    createdCharacterIds.length = 0;
  });

  it('detects practice games via isPractice', () => {
    const players: string[] = [];

    expect(new GameService(players).isPractice).toBe(false);
    expect(new GameService(players, { type: 'tower' }).isPractice).toBe(false);
    expect(new GameService(players, { type: 'practice' }).isPractice).toBe(true);
  });

  it('returns an error when character is not in a game', async () => {
    const { character } = await createTestCharacter();

    expect(leaveGame(character)).toEqual({ error: true, message: 'Вы не в игре' });
  });

  it('returns an error for non-practice games and does not kick', async () => {
    const { character, game } = await setupGame();
    const runSpy = spyOn(character.performance, 'addGameRun').mockResolvedValue();

    try {
      expect(leaveGame(character)).toEqual({
        error: true,
        message: 'Выйти можно только из тренировки',
      });
      expect(game.players.getById(character.id)).toBeDefined();
      expect(arena.games[gameId]).toBe(game);
      expect(character.gameId).toBe(gameId);
      expect(runSpy).not.toHaveBeenCalled();
    } finally {
      runSpy.mockRestore();
    }
  });

  it('leaves a practice game without a run/PSR penalty and emits kick with run reason', async () => {
    const { character, game } = await setupGame({ type: 'practice' });
    const runSpy = spyOn(character.performance, 'addGameRun').mockResolvedValue();
    const kicks: { reason: string; playerId: string }[] = [];
    game.on('kick', ({ reason, player }) => kicks.push({ reason, playerId: player.id }));

    try {
      expect(leaveGame(character)).toEqual({ success: true });
      expect(game.players.getById(character.id)).toBeUndefined();
      expect(game.players.players).toHaveLength(0);
      expect(game.info.players).not.toContain(character.id);
      expect(character.gameId).toBe('');
      expect(runSpy).not.toHaveBeenCalled();
      expect(kicks).toEqual([{ reason: 'run', playerId: character.id }]);
    } finally {
      runSpy.mockRestore();
    }
  });

  it('rejects leaving when the game is already ending and does not kick', async () => {
    const { character, game } = await setupGame({ type: 'practice' });
    const runSpy = spyOn(character.performance, 'addGameRun').mockResolvedValue();
    const kickListener = () => {
      throw new Error('kick should not be emitted');
    };
    game.on('kick', kickListener);
    game.beforeEnd();

    try {
      expect(game.isEnding).toBe(true);
      expect(leaveGame(character)).toEqual({ error: true, message: 'Игра уже завершается' });
      expect(game.players.getById(character.id)).toBeDefined();
      expect(character.gameId).toBe(gameId);
      expect(runSpy).not.toHaveBeenCalled();
    } finally {
      game.off('kick', kickListener);
      runSpy.mockRestore();
    }
  });

  it('does not penalize AFK kicks in practice games but keeps penalty in other games', async () => {
    const practice = await setupGame({ type: 'practice' });
    const practiceRunSpy = spyOn(practice.character.performance, 'addGameRun').mockResolvedValue();

    try {
      practice.game.kick(practice.character.id, 'afk');
      expect(practiceRunSpy).not.toHaveBeenCalled();
    } finally {
      practiceRunSpy.mockRestore();
    }

    delete arena.games[gameId];
    const regular = await setupGame();
    const regularRunSpy = spyOn(regular.character.performance, 'addGameRun').mockResolvedValue();

    try {
      regular.game.kick(regular.character.id, 'run');
      expect(regularRunSpy).toHaveBeenCalledTimes(1);
    } finally {
      regularRunSpy.mockRestore();
    }
  });
});
