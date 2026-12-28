import { afterEach, describe, expect, it, spyOn } from 'bun:test';
import { bot } from '@/bot/instance';
import { checkUserIsChannelAdmin } from '@/helpers/channelHelper';

const spies: Array<{ mockRestore: () => void }> = [];

function stubGetChatMember(
  impl: (chatId: string | number, userId: number) => Promise<{ status: string }>,
) {
  const spy = spyOn(bot.api, 'getChatMember');
  spy.mockImplementation(impl as never);
  spies.push(spy);
  return spy;
}

describe('checkUserIsChannelAdmin', () => {
  afterEach(() => {
    for (const spy of spies.splice(0)) {
      spy.mockRestore();
    }
  });

  it('returns true for channel administrator', async () => {
    stubGetChatMember(async () => ({ status: 'administrator' }));

    await expect(checkUserIsChannelAdmin(123, -100500)).resolves.toBe(true);
  });

  it('returns true for channel creator', async () => {
    stubGetChatMember(async () => ({ status: 'creator' }));

    await expect(checkUserIsChannelAdmin('123', -100500)).resolves.toBe(true);
  });

  it.each(['member', 'restricted', 'left', 'kicked'])(
    'returns false for status %s',
    async (status) => {
      stubGetChatMember(async () => ({ status }));

      await expect(checkUserIsChannelAdmin(123, -100500)).resolves.toBe(false);
    },
  );

  it('passes chat id and numeric user id to getChatMember', async () => {
    const calls: Array<[string | number, number]> = [];
    stubGetChatMember(async (chatId, userId) => {
      calls.push([chatId, userId]);
      return { status: 'creator' };
    });

    await checkUserIsChannelAdmin('42', -100500);

    expect(calls).toEqual([[-100500, 42]]);
  });

  it('returns false when getChatMember throws', async () => {
    stubGetChatMember(async () => {
      throw new Error('Bad Request: chat not found');
    });

    await expect(checkUserIsChannelAdmin(123, -100500)).resolves.toBe(false);
  });
});
