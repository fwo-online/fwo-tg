import { sleep } from 'bun';
import arena from '@/arena';
import { BOT_CHAT_ID, deleteTopic } from '@/helpers/channelHelper';
import { GameModel } from '@/models/game';

export const TOPIC_TTL_DAYS = 5;
export const TOPIC_TTL_MS = TOPIC_TTL_DAYS * 24 * 60 * 60 * 1000;
export const DELETE_DELAY_MS = 1000;

interface TelegramApiErrorLike {
  error_code?: number;
  description?: string;
  message?: string;
}

function getErrorCode(error: unknown): number | undefined {
  if (!error || typeof error !== 'object') {
    return undefined;
  }
  const code = (error as TelegramApiErrorLike).error_code;
  return typeof code === 'number' ? code : undefined;
}

function getErrorDescription(error: unknown): string {
  if (!error || typeof error !== 'object') {
    return String(error);
  }
  const err = error as TelegramApiErrorLike;
  return err.description ?? err.message ?? String(error);
}

function isTopicNotFoundError(error: unknown): boolean {
  return (
    getErrorCode(error) === 400 &&
    /message thread not found|TOPIC_ID_INVALID/i.test(getErrorDescription(error))
  );
}

function isAbortBatchError(error: unknown): boolean {
  const code = getErrorCode(error);
  if (code === 429 || code === 403) {
    return true;
  }
  return (
    code === 400 &&
    /not enough rights|CHAT_ADMIN_REQUIRED|chat not found|BOT_WAS_KICKED/i.test(
      getErrorDescription(error),
    )
  );
}

function getProtectedChangelogThreadId(env: NodeJS.ProcessEnv): number | undefined {
  const raw = env.CHANGELOG_THREAD_ID?.trim();
  if (!raw) {
    return undefined;
  }
  const num = Number(raw);
  return Number.isInteger(num) && num > 0 ? num : undefined;
}

export interface CleanupTopicOptions {
  now?: Date;
  delayMs?: number;
  env?: NodeJS.ProcessEnv;
  deleteTopicFn?: (chat: string | number, thread: number) => Promise<unknown>;
  sleepFn?: (ms: number) => Promise<void>;
}

export async function cleanupOldGameTopics(options: CleanupTopicOptions = {}): Promise<void> {
  const now = options.now ?? new Date();
  const delayMs = options.delayMs ?? DELETE_DELAY_MS;
  const env = options.env ?? process.env;
  const deleteTopicFn = options.deleteTopicFn ?? deleteTopic;
  const sleepFn = options.sleepFn ?? sleep;

  try {
    const cutoff = new Date(now.getTime() - TOPIC_TTL_MS);
    const changelogThreadId = getProtectedChangelogThreadId(env);

    const games = await GameModel.find({
      createdAt: { $lte: cutoff },
      threadId: { $gt: 1 },
    })
      .select('_id threadId')
      .lean();

    let deleted = 0;

    for (let i = 0; i < games.length; i++) {
      const game = games[i];
      const threadId = game.threadId;

      if (!threadId || !Number.isInteger(threadId) || threadId <= 1) {
        continue;
      }

      if (changelogThreadId !== undefined && threadId === changelogThreadId) {
        continue;
      }

      if (arena.games[game._id.toString()]) {
        continue;
      }

      let shouldUnset = false;
      let shouldAbort = false;

      try {
        await deleteTopicFn(BOT_CHAT_ID, threadId);
        shouldUnset = true;
        deleted++;
      } catch (error) {
        if (isTopicNotFoundError(error)) {
          shouldUnset = true;
        } else if (isAbortBatchError(error)) {
          console.error(
            `[TopicCleanup] Aborting cleanup batch on Telegram error (${getErrorCode(error)}): ${getErrorDescription(error)}`,
          );
          shouldAbort = true;
        } else {
          console.error(
            `[TopicCleanup] Failed to delete topic ${threadId} (game ${game._id}):`,
            error,
          );
        }
      }

      if (shouldUnset) {
        try {
          await GameModel.updateOne({ _id: game._id }, { $unset: { threadId: 1 } });
        } catch (error) {
          console.error(
            `[TopicCleanup] Failed to unset threadId ${threadId} (game ${game._id}):`,
            error,
          );
        }
      }

      if (shouldAbort) {
        break;
      }

      if (delayMs > 0 && i < games.length - 1) {
        await sleepFn(delayMs);
      }
    }

    if (deleted > 0) {
      console.log(`[TopicCleanup] Deleted ${deleted} old game topic(s)`);
    }
  } catch (error) {
    console.error('[TopicCleanup] Unexpected error during cleanup:', error);
  }
}

export const scheduleCleanupGameTopics = () => {
  return Bun.cron('@daily', async () => {
    await cleanupOldGameTopics();
  });
};
