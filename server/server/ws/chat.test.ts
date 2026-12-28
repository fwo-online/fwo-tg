import { describe, expect, it } from 'bun:test';
import { CHAT_RATE_LIMIT_MAX, CHAT_RATE_LIMIT_WINDOW_MS } from '@fwo/shared';
import type { Server, Socket } from '@/server/ws';
import {
  type ChatMessageRecord,
  type ChatRepository,
  ChatService,
} from '@/services/chat/ChatService';
import { SlidingWindowRateLimiter } from '@/services/chat/rateLimiter';
import { registerChatHandlers } from './chat';

type ChatHandler = (payload: unknown, callback: (response: unknown) => void) => unknown;

type EmittedEvent = { room: string; event: string; args: unknown[] };

const createHarness = (
  limiter = new SlidingWindowRateLimiter(CHAT_RATE_LIMIT_MAX, CHAT_RATE_LIMIT_WINDOW_MS),
) => {
  const records: ChatMessageRecord[] = [];
  let seq = 0;

  const repo: ChatRepository = {
    async create(record) {
      const persisted: ChatMessageRecord = { ...record, id: record.id || `msg-${++seq}` };
      records.push(persisted);
      return persisted;
    },
    async findHistory({ channel, before, limit }) {
      return records
        .filter((record) => record.channel === channel)
        .filter((record) => !before || record.createdAt.getTime() < before.getTime())
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
        .slice(-limit);
    },
  };

  const service = new ChatService(repo, limiter, () => new Date('2026-03-04T05:06:07.000Z'));

  const handlers = new Map<string, ChatHandler>();
  const joinedRooms: string[] = [];
  const emitted: EmittedEvent[] = [];

  const fakeSocket = {
    data: {
      character: {
        id: 'char-1',
        nickname: 'Hero',
        owner: 'owner-1',
        clan: { name: 'Knights' },
      },
    },
    join(room: string) {
      joinedRooms.push(room);
      return Promise.resolve();
    },
    on(event: string, handler: ChatHandler) {
      handlers.set(event, handler);
    },
  } as unknown as Socket;

  const fakeIo = {
    to(room: string) {
      return {
        emit(event: string, ...args: unknown[]) {
          emitted.push({ room, event, args });
        },
      };
    },
  } as unknown as Server;

  registerChatHandlers(fakeIo, fakeSocket, service);

  const call = async (event: string, payload: unknown) => {
    const handler = handlers.get(event);
    if (!handler) {
      throw new Error(`No handler registered for ${event}`);
    }

    let response: unknown;
    let called = false;
    const result = handler(payload, (value) => {
      called = true;
      response = value;
    });

    if (result instanceof Promise) {
      await result;
    }
    await new Promise((resolve) => setTimeout(resolve, 0));

    if (!called) {
      throw new Error(`Callback was not called for ${event}`);
    }

    return response;
  };

  return { handlers, joinedRooms, emitted, records, service, call };
};

describe('chat websocket handlers', () => {
  it('joins the global chat room on registration and answers chat:history', async () => {
    const harness = createHarness();

    expect(harness.joinedRooms).toEqual(['chat:global']);

    const response = await harness.call('chat:history', { channel: 'global' });
    expect(response).toEqual({ channel: 'global', messages: [], hasMore: false });
  });

  it('handles chat:send, broadcasts chat:new to the channel room and stores history', async () => {
    const harness = createHarness();

    const response = await harness.call('chat:send', {
      channel: 'global',
      text: '  Привет\u200B  мир  ',
    });

    const expectedMessage = {
      id: 'msg-1',
      channel: 'global',
      author: { id: 'char-1', nick: 'Hero', clan: 'Knights' },
      text: 'Привет мир',
      createdAt: '2026-03-04T05:06:07.000Z',
    };

    expect(response).toEqual({ message: expectedMessage });
    expect(harness.emitted).toEqual([
      { room: 'chat:global', event: 'chat:new', args: [expectedMessage] },
    ]);

    const history = await harness.call('chat:history', { channel: 'global' });
    expect(history).toEqual({
      channel: 'global',
      messages: [expectedMessage],
      hasMore: false,
    });
  });

  it('returns validation errors on empty text without emitting', async () => {
    const harness = createHarness();

    const response = await harness.call('chat:send', { channel: 'global', text: '   ' });

    expect(response).toEqual({ error: true, message: 'Сообщение не может быть пустым' });
    expect(harness.emitted).toEqual([]);
  });

  it('returns rate limit errors without emitting', async () => {
    const harness = createHarness(new SlidingWindowRateLimiter(1, 60_000));

    const first = await harness.call('chat:send', { channel: 'global', text: 'one' });
    expect(first).toMatchObject({ message: { text: 'one' } });
    expect(harness.emitted).toHaveLength(1);

    const second = await harness.call('chat:send', { channel: 'global', text: 'two' });

    expect(second).toEqual({
      error: true,
      message: 'Слишком часто! Попробуйте через 60 с.',
    });
    expect(harness.emitted).toHaveLength(1);
  });
});
