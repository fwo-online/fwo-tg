import { describe, expect, it } from 'bun:test';
import {
  CHAT_HISTORY_PAGE_SIZE,
  CHAT_RATE_LIMIT_MAX,
  CHAT_RATE_LIMIT_WINDOW_MS,
  type ChatAuthor,
  type ChatChannel,
  type ChatMessage,
} from '@fwo/shared';
import ValidationError from '@/arena/errors/ValidationError';
import { type ChatMessageRecord, type ChatRepository, ChatService } from './ChatService';
import { SlidingWindowRateLimiter } from './rateLimiter';

class FakeChatRepository implements ChatRepository {
  records: ChatMessageRecord[] = [];
  lastCreate?: ChatMessageRecord;
  lastFindParams?: { channel: ChatChannel; before?: Date; limit: number };
  private seq = 0;

  async create(record: ChatMessageRecord): Promise<ChatMessageRecord> {
    const persisted: ChatMessageRecord = { ...record, id: record.id || `msg-${++this.seq}` };
    this.lastCreate = record;
    this.records.push(persisted);
    return persisted;
  }

  async findHistory(params: {
    channel: ChatChannel;
    before?: Date;
    limit: number;
  }): Promise<ChatMessageRecord[]> {
    this.lastFindParams = params;
    const matching = this.records
      .filter((record) => record.channel === params.channel)
      .filter((record) => !params.before || record.createdAt.getTime() < params.before.getTime())
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    return matching.slice(-params.limit);
  }
}

const AUTHOR: ChatAuthor = { id: 'u-1', nick: 'Hero' };
const FIXED_NOW = new Date('2026-02-03T04:05:06.000Z');

const makeRecord = (
  index: number,
  overrides: Partial<ChatMessageRecord> = {},
): ChatMessageRecord => ({
  id: `rec-${index}`,
  channel: 'global',
  author: AUTHOR,
  text: `message ${index}`,
  createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, index)),
  ...overrides,
});

const createService = (
  repo: FakeChatRepository,
  now: () => Date = () => FIXED_NOW,
  limiter = new SlidingWindowRateLimiter(CHAT_RATE_LIMIT_MAX, CHAT_RATE_LIMIT_WINDOW_MS),
) => new ChatService(repo, limiter, now);

const catchError = async (promise: Promise<unknown>): Promise<unknown> =>
  promise.then(
    () => {
      throw new Error('Expected promise to reject');
    },
    (error: unknown) => error,
  );

describe('ChatService.history', () => {
  it('maps records to ChatMessage DTO with ISO dates and omits missing clan', async () => {
    const repo = new FakeChatRepository();
    const service = createService(repo);
    repo.records.push(
      makeRecord(0, { author: { id: 'u-1', nick: 'Hero', clan: 'Knights' } }),
      makeRecord(1),
    );

    const history = await service.history({ channel: 'global' });

    expect(history).toEqual({
      channel: 'global',
      messages: [
        {
          id: 'rec-0',
          channel: 'global',
          author: { id: 'u-1', nick: 'Hero', clan: 'Knights' },
          text: 'message 0',
          createdAt: '2026-01-01T00:00:00.000Z',
        },
        {
          id: 'rec-1',
          channel: 'global',
          author: { id: 'u-1', nick: 'Hero' },
          text: 'message 1',
          createdAt: '2026-01-01T00:00:01.000Z',
        },
      ],
      hasMore: false,
    });
    expect('clan' in history.messages[1].author).toBe(false);
    expect(repo.lastFindParams?.limit).toBe(CHAT_HISTORY_PAGE_SIZE + 1);
  });

  it('returns hasMore true and trims the oldest row when more than page size exist', async () => {
    const repo = new FakeChatRepository();
    const service = createService(repo);
    for (let i = 0; i < CHAT_HISTORY_PAGE_SIZE + 1; i += 1) {
      repo.records.push(makeRecord(i));
    }

    const history = await service.history({ channel: 'global' });

    expect(history.hasMore).toBe(true);
    expect(history.messages).toHaveLength(CHAT_HISTORY_PAGE_SIZE);
    expect(history.messages[0].id).toBe('rec-1');
    expect(history.messages[history.messages.length - 1].id).toBe(`rec-${CHAT_HISTORY_PAGE_SIZE}`);
  });

  it('passes before as Date to the repository', async () => {
    const repo = new FakeChatRepository();
    const service = createService(repo);
    repo.records.push(makeRecord(0), makeRecord(10));

    const history = await service.history({
      channel: 'global',
      before: '2026-01-01T00:00:05.000Z',
    });

    expect(repo.lastFindParams?.before).toBeInstanceOf(Date);
    expect(repo.lastFindParams?.before?.toISOString()).toBe('2026-01-01T00:00:05.000Z');
    expect(history.messages.map((message) => message.id)).toEqual(['rec-0']);
  });

  it('rejects invalid before date with ValidationError', async () => {
    const service = createService(new FakeChatRepository());

    const error = await catchError(service.history({ channel: 'global', before: 'not-a-date' }));

    expect(error).toBeInstanceOf(ValidationError);
    expect((error as Error).message).toBe('Некорректная дата истории');
  });

  it('rejects unknown and game channels with ValidationError', async () => {
    const service = createService(new FakeChatRepository());

    for (const channel of [undefined, 'lobby', 'game:abc', null, 42]) {
      const error = await catchError(service.history({ channel }));
      expect(error).toBeInstanceOf(ValidationError);
      expect((error as Error).message).toBe('Канал чата недоступен');
    }
  });
});

describe('ChatService.send', () => {
  it('sanitizes text and persists author, channel and createdAt', async () => {
    const repo = new FakeChatRepository();
    const service = createService(repo);

    const message = await service.send({
      channel: 'global',
      text: '  Hello\u200B   world \u0007\r\n\tnew  line\n\n\n\nend  ',
      author: { id: 'u-1', nick: 'Hero', clan: 'Knights' },
      rateLimitKey: 'owner-1',
    });

    expect(message).toEqual({
      id: 'msg-1',
      channel: 'global',
      author: { id: 'u-1', nick: 'Hero', clan: 'Knights' },
      text: 'Hello world\nnew line\n\nend',
      createdAt: FIXED_NOW.toISOString(),
    });
    expect(repo.lastCreate).toMatchObject({
      id: '',
      channel: 'global',
      author: { id: 'u-1', nick: 'Hero', clan: 'Knights' },
      text: 'Hello world\nnew line\n\nend',
      createdAt: FIXED_NOW,
    });
    expect(repo.lastCreate?.expiresAt).toBeUndefined();
  });

  it('omits clan from author when it is absent', async () => {
    const repo = new FakeChatRepository();
    const service = createService(repo);

    const message = await service.send({
      channel: 'global',
      text: 'hello',
      author: { id: 'u-2', nick: 'Mage' },
      rateLimitKey: 'owner-2',
    });

    expect(message.author).toEqual({ id: 'u-2', nick: 'Mage' });
    expect('clan' in message.author).toBe(false);
    expect(repo.lastCreate).toBeDefined();
    expect(Object.hasOwn(repo.lastCreate?.author ?? {}, 'clan')).toBe(false);
  });

  it('rejects empty or whitespace-only messages', async () => {
    const service = createService(new FakeChatRepository());

    for (const text of ['', '   ', ' \n\t ', '\u200B\u200B', undefined, null, 42]) {
      const error = await catchError(
        service.send({ channel: 'global', text, author: AUTHOR, rateLimitKey: 'owner-1' }),
      );
      expect(error).toBeInstanceOf(ValidationError);
      expect((error as Error).message).toBe('Сообщение не может быть пустым');
    }
  });

  it('rejects messages longer than 500 characters', async () => {
    const service = createService(new FakeChatRepository());

    const error = await catchError(
      service.send({
        channel: 'global',
        text: 'а'.repeat(501),
        author: AUTHOR,
        rateLimitKey: 'owner-1',
      }),
    );
    expect(error).toBeInstanceOf(ValidationError);
    expect((error as Error).message).toBe('Сообщение слишком длинное (максимум 500 символов)');

    const message: ChatMessage = await service.send({
      channel: 'global',
      text: 'а'.repeat(500),
      author: AUTHOR,
      rateLimitKey: 'owner-1',
    });
    expect(message.text).toHaveLength(500);
  });

  it('rejects unsupported channels', async () => {
    const service = createService(new FakeChatRepository());

    for (const channel of ['lobby', 'game:abc', undefined]) {
      const error = await catchError(
        service.send({ channel, text: 'hello', author: AUTHOR, rateLimitKey: 'owner-1' }),
      );
      expect(error).toBeInstanceOf(ValidationError);
      expect((error as Error).message).toBe('Канал чата недоступен');
    }
  });

  it('rate limits after 10 messages per minute and allows again after window', async () => {
    const repo = new FakeChatRepository();
    let current = new Date(FIXED_NOW.getTime());
    const service = createService(repo, () => current);

    for (let i = 0; i < CHAT_RATE_LIMIT_MAX; i += 1) {
      const message = await service.send({
        channel: 'global',
        text: `message ${i}`,
        author: AUTHOR,
        rateLimitKey: 'owner-1',
      });
      expect(message.text).toBe(`message ${i}`);
    }

    current = new Date(FIXED_NOW.getTime() + 30_000);
    const halfWindowError = await catchError(
      service.send({ channel: 'global', text: 'blocked', author: AUTHOR, rateLimitKey: 'owner-1' }),
    );
    expect(halfWindowError).toBeInstanceOf(ValidationError);
    expect((halfWindowError as Error).message).toBe('Слишком часто! Попробуйте через 30 с.');

    current = new Date(FIXED_NOW.getTime() + 59_000);
    const nearlyWindowError = await catchError(
      service.send({ channel: 'global', text: 'blocked', author: AUTHOR, rateLimitKey: 'owner-1' }),
    );
    expect(nearlyWindowError).toBeInstanceOf(ValidationError);
    expect((nearlyWindowError as Error).message).toBe('Слишком часто! Попробуйте через 1 с.');

    current = new Date(FIXED_NOW.getTime() + 60_000);
    const allowed = await service.send({
      channel: 'global',
      text: 'after window',
      author: AUTHOR,
      rateLimitKey: 'owner-1',
    });
    expect(allowed.text).toBe('after window');
  });
});
