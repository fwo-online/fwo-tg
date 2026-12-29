import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test';
import { Types } from 'mongoose';
import arena from '@/arena';
import { BOT_CHAT_ID } from '@/helpers/channelHelper';
import { cleanupOldGameTopics, TOPIC_TTL_MS } from '@/helpers/topicCleanupHelper';
import { GameModel } from '@/models/game';

interface MockGameRow {
  _id: Types.ObjectId;
  threadId?: number;
}

function mockGameQuery(rows: MockGameRow[]) {
  const lean = mock(async () => rows);
  const select = mock(() => ({ lean }));
  const findSpy = spyOn(GameModel, 'find').mockReturnValue({ select } as never);
  const updateSpy = spyOn(GameModel, 'updateOne').mockResolvedValue({
    acknowledged: true,
    matchedCount: 1,
    modifiedCount: 1,
    upsertedCount: 0,
    upsertedId: null,
  });

  return { findSpy, updateSpy };
}

afterEach(() => {
  mock.restore();
  for (const key of Object.keys(arena.games)) {
    delete arena.games[key];
  }
});

describe('cleanupOldGameTopics', () => {
  it('queries games older than 5 days with threadId > 1, deletes topics, and unsets threadId', async () => {
    const now = new Date('2026-12-29T12:00:00.000Z');
    const gameA = { _id: new Types.ObjectId(), threadId: 101 };
    const gameB = { _id: new Types.ObjectId(), threadId: 202 };
    const { findSpy, updateSpy } = mockGameQuery([gameA, gameB]);

    const deleteTopicFn = mock(async () => true as const);
    const sleepFn = mock(async () => {});

    await cleanupOldGameTopics({ delayMs: 500, deleteTopicFn, env: {}, now, sleepFn });

    expect(findSpy).toHaveBeenCalledWith({
      createdAt: { $lte: new Date(now.getTime() - TOPIC_TTL_MS) },
      threadId: { $gt: 1 },
    });
    expect(deleteTopicFn).toHaveBeenCalledTimes(2);
    expect(deleteTopicFn).toHaveBeenNthCalledWith(1, BOT_CHAT_ID, 101);
    expect(deleteTopicFn).toHaveBeenNthCalledWith(2, BOT_CHAT_ID, 202);
    expect(updateSpy).toHaveBeenCalledTimes(2);
    expect(updateSpy).toHaveBeenNthCalledWith(1, { _id: gameA._id }, { $unset: { threadId: 1 } });
    expect(updateSpy).toHaveBeenNthCalledWith(2, { _id: gameB._id }, { $unset: { threadId: 1 } });
    expect(sleepFn).toHaveBeenCalledTimes(1);
    expect(sleepFn).toHaveBeenCalledWith(500);
  });

  it('skips General topic (threadId <= 1), CHANGELOG_THREAD_ID, and active games in arena.games', async () => {
    const activeId = new Types.ObjectId();
    const generalGame = { _id: new Types.ObjectId(), threadId: 1 };
    const changelogGame = { _id: new Types.ObjectId(), threadId: 77 };
    const activeGame = { _id: activeId, threadId: 303 };
    const expiredGame = { _id: new Types.ObjectId(), threadId: 404 };

    arena.games[activeId.toString()] = {} as never;
    const { updateSpy } = mockGameQuery([generalGame, changelogGame, activeGame, expiredGame]);
    const deleteTopicFn = mock(async () => true as const);
    const sleepFn = mock(async () => {});

    await cleanupOldGameTopics({
      delayMs: 1000,
      deleteTopicFn,
      env: { CHANGELOG_THREAD_ID: '77' },
      sleepFn,
    });

    expect(deleteTopicFn).toHaveBeenCalledTimes(1);
    expect(deleteTopicFn).toHaveBeenCalledWith(BOT_CHAT_ID, 404);
    expect(updateSpy).toHaveBeenCalledTimes(1);
    expect(updateSpy).toHaveBeenCalledWith({ _id: expiredGame._id }, { $unset: { threadId: 1 } });
    expect(sleepFn).not.toHaveBeenCalled();
  });

  it('unsets threadId and continues batch when Telegram reports TOPIC_ID_INVALID or thread not found', async () => {
    const gameA = { _id: new Types.ObjectId(), threadId: 101 };
    const gameB = { _id: new Types.ObjectId(), threadId: 202 };
    const gameC = { _id: new Types.ObjectId(), threadId: 303 };
    const { updateSpy } = mockGameQuery([gameA, gameB, gameC]);

    const deleteTopicFn = mock(async (_chat: string | number, thread: number) => {
      if (thread === 101) {
        throw { description: 'Bad Request: TOPIC_ID_INVALID', error_code: 400 };
      }
      if (thread === 202) {
        throw { description: 'Bad Request: message thread not found', error_code: 400 };
      }
      return true as const;
    });
    const sleepFn = mock(async () => {});

    await cleanupOldGameTopics({ delayMs: 0, deleteTopicFn, env: {}, sleepFn });

    expect(deleteTopicFn).toHaveBeenCalledTimes(3);
    expect(updateSpy).toHaveBeenCalledTimes(3);
    expect(updateSpy).toHaveBeenNthCalledWith(1, { _id: gameA._id }, { $unset: { threadId: 1 } });
    expect(updateSpy).toHaveBeenNthCalledWith(2, { _id: gameB._id }, { $unset: { threadId: 1 } });
    expect(updateSpy).toHaveBeenNthCalledWith(3, { _id: gameC._id }, { $unset: { threadId: 1 } });
  });

  it('aborts the rest of the batch on 429 rate limit without unsetting threadId', async () => {
    const gameA = { _id: new Types.ObjectId(), threadId: 101 };
    const gameB = { _id: new Types.ObjectId(), threadId: 202 };
    const { updateSpy } = mockGameQuery([gameA, gameB]);

    const consoleErrorSpy = spyOn(console, 'error').mockImplementation(() => {});
    const deleteTopicFn = mock(async () => {
      throw { description: 'Too Many Requests: retry after 30', error_code: 429 };
    });
    const sleepFn = mock(async () => {});

    await cleanupOldGameTopics({ delayMs: 1000, deleteTopicFn, env: {}, sleepFn });

    expect(deleteTopicFn).toHaveBeenCalledTimes(1);
    expect(updateSpy).not.toHaveBeenCalled();
    expect(sleepFn).not.toHaveBeenCalled();
    expect(consoleErrorSpy).toHaveBeenCalled();
  });

  it('aborts the rest of the batch on 403 or missing rights without unsetting threadId', async () => {
    const gameA = { _id: new Types.ObjectId(), threadId: 101 };
    const gameB = { _id: new Types.ObjectId(), threadId: 202 };
    const { updateSpy } = mockGameQuery([gameA, gameB]);

    const consoleErrorSpy = spyOn(console, 'error').mockImplementation(() => {});
    const deleteTopicFn = mock(async () => {
      throw {
        description: 'Bad Request: not enough rights to delete forum topic',
        error_code: 400,
      };
    });
    const sleepFn = mock(async () => {});

    await cleanupOldGameTopics({ delayMs: 1000, deleteTopicFn, env: {}, sleepFn });

    expect(deleteTopicFn).toHaveBeenCalledTimes(1);
    expect(updateSpy).not.toHaveBeenCalled();
    expect(sleepFn).not.toHaveBeenCalled();
    expect(consoleErrorSpy).toHaveBeenCalled();
  });

  it('logs unexpected errors and continues processing subsequent topics', async () => {
    const gameA = { _id: new Types.ObjectId(), threadId: 101 };
    const gameB = { _id: new Types.ObjectId(), threadId: 202 };
    const { updateSpy } = mockGameQuery([gameA, gameB]);

    const consoleErrorSpy = spyOn(console, 'error').mockImplementation(() => {});
    const deleteTopicFn = mock(async (_chat: string | number, thread: number) => {
      if (thread === 101) {
        throw new Error('Network timeout');
      }
      return true as const;
    });
    const sleepFn = mock(async () => {});

    await cleanupOldGameTopics({ delayMs: 0, deleteTopicFn, env: {}, sleepFn });

    expect(deleteTopicFn).toHaveBeenCalledTimes(2);
    expect(updateSpy).toHaveBeenCalledTimes(1);
    expect(updateSpy).toHaveBeenCalledWith({ _id: gameB._id }, { $unset: { threadId: 1 } });
    expect(consoleErrorSpy).toHaveBeenCalled();
  });

  it('continues processing remaining topics when $unset fails after TOPIC_ID_INVALID', async () => {
    const gameA = { _id: new Types.ObjectId(), threadId: 101 };
    const gameB = { _id: new Types.ObjectId(), threadId: 202 };
    const { updateSpy } = mockGameQuery([gameA, gameB]);

    updateSpy.mockRejectedValueOnce(new Error('Primary stepped down'));

    const consoleErrorSpy = spyOn(console, 'error').mockImplementation(() => {});
    const deleteTopicFn = mock(async (_chat: string | number, thread: number) => {
      if (thread === 101) {
        throw { description: 'Bad Request: TOPIC_ID_INVALID', error_code: 400 };
      }
      return true as const;
    });
    const sleepFn = mock(async () => {});

    await cleanupOldGameTopics({ delayMs: 0, deleteTopicFn, env: {}, sleepFn });

    expect(deleteTopicFn).toHaveBeenCalledTimes(2);
    expect(updateSpy).toHaveBeenCalledTimes(2);
    expect(updateSpy).toHaveBeenNthCalledWith(2, { _id: gameB._id }, { $unset: { threadId: 1 } });
    expect(consoleErrorSpy).toHaveBeenCalled();
  });

  it('catches DB query errors without throwing', async () => {
    spyOn(GameModel, 'find').mockImplementation(() => {
      throw new Error('Mongo disconnected');
    });
    const consoleErrorSpy = spyOn(console, 'error').mockImplementation(() => {});

    await expect(cleanupOldGameTopics({ delayMs: 0, env: {} })).resolves.toBeUndefined();
    expect(consoleErrorSpy).toHaveBeenCalled();
  });
});
