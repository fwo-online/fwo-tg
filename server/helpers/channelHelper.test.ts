import { describe, expect, it } from 'bun:test';
import type { Bot } from 'grammy';
import { checkUserIsChannelAdmin } from '@/helpers/channelHelper';

function createBot(
  getChatMember: (chatId: string | number, userId: number) => Promise<{ status: string }>,
) {
  return {
    api: { getChatMember },
  } as unknown as Pick<Bot, 'api'>;
}

describe('checkUserIsChannelAdmin', () => {
  it('returns true for channel administrator', async () => {
    const bot = createBot(async () => ({ status: 'administrator' }));

    await expect(checkUserIsChannelAdmin(bot, 123, -100500)).resolves.toBe(true);
  });

  it('returns true for channel creator', async () => {
    const bot = createBot(async () => ({ status: 'creator' }));

    await expect(checkUserIsChannelAdmin(bot, '123', -100500)).resolves.toBe(true);
  });

  it.each(['member', 'restricted', 'left', 'kicked'])(
    'returns false for status %s',
    async (status) => {
      const bot = createBot(async () => ({ status }));

      await expect(checkUserIsChannelAdmin(bot, 123, -100500)).resolves.toBe(false);
    },
  );

  it('passes chat id and numeric user id to getChatMember', async () => {
    const calls: Array<[string | number, number]> = [];
    const bot = createBot(async (chatId, userId) => {
      calls.push([chatId, userId]);
      return { status: 'creator' };
    });

    await checkUserIsChannelAdmin(bot, '42', -100500);

    expect(calls).toEqual([[-100500, 42]]);
  });

  it('returns false when getChatMember throws', async () => {
    const bot = createBot(async () => {
      throw new Error('Bad Request: chat not found');
    });

    await expect(checkUserIsChannelAdmin(bot, 123, -100500)).resolves.toBe(false);
  });
});
