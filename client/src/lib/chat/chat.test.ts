import { describe, expect, it } from 'bun:test';
import type { ChatAuthor, ChatMessage } from '@fwo/shared';
import {
  appendChatMessage,
  CHAT_BOTTOM_THRESHOLD_PX,
  CHAT_PREVIEW_EMPTY,
  formatChatTime,
  getChatAuthorName,
  getChatPreviewText,
  getMsUntilNextLocalMidnight,
  isChatNearBottom,
  isChatTickerHidden,
  MAX_CACHED_MESSAGES,
  mergeChatMessages,
  wasChatTrimmed,
} from './chat';

const author = (overrides: Partial<ChatAuthor> = {}): ChatAuthor => ({
  id: 'author-1',
  nick: 'Hero',
  ...overrides,
});

const makeMessage = (
  id: string,
  createdAt: string,
  overrides: Partial<ChatMessage> = {},
): ChatMessage => ({
  id,
  channel: 'global',
  author: author(),
  text: `text ${id}`,
  createdAt,
  ...overrides,
});

describe('mergeChatMessages', () => {
  it('sorts messages ascending by createdAt', () => {
    const current = [makeMessage('b', '2026-01-01T10:01:00.000Z')];
    const incoming = [
      makeMessage('c', '2026-01-01T10:02:00.000Z'),
      makeMessage('a', '2026-01-01T10:00:00.000Z'),
    ];

    const result = mergeChatMessages(current, incoming);

    expect(result.map(({ id }) => id)).toEqual(['a', 'b', 'c']);
  });

  it('dedups by id with the later entry winning', () => {
    const current = [makeMessage('same', '2026-01-01T10:00:00.000Z', { text: 'old' })];
    const incoming = [
      makeMessage('same', '2026-01-01T10:00:00.000Z', { text: 'older' }),
      makeMessage('same', '2026-01-01T10:00:00.000Z', { text: 'new' }),
    ];

    const result = mergeChatMessages(current, incoming);

    expect(result).toHaveLength(1);
    expect(result[0]?.text).toBe('new');
  });

  it('tie-breaks equal timestamps by id ascending', () => {
    const timestamp = '2026-01-01T10:00:00.000Z';
    const result = mergeChatMessages(
      [makeMessage('z', timestamp), makeMessage('a', timestamp)],
      [makeMessage('m', timestamp)],
    );

    expect(result.map(({ id }) => id)).toEqual(['a', 'm', 'z']);
  });

  it('does not mutate the inputs', () => {
    const current = [makeMessage('b', '2026-01-01T10:01:00.000Z')];
    const incoming = [makeMessage('a', '2026-01-01T10:00:00.000Z')];

    mergeChatMessages(current, incoming);

    expect(current.map(({ id }) => id)).toEqual(['b']);
    expect(incoming.map(({ id }) => id)).toEqual(['a']);
  });
});

describe('appendChatMessage', () => {
  it('inserts the message in order', () => {
    const current = [makeMessage('a', '2026-01-01T10:00:00.000Z')];
    const next = makeMessage('b', '2026-01-01T10:01:00.000Z');

    const result = appendChatMessage(current, next);

    expect(result.map(({ id }) => id)).toEqual(['a', 'b']);
  });

  it('keeps only the last MAX_CACHED_MESSAGES messages', () => {
    const messages: ChatMessage[] = [];
    for (let index = 0; index < MAX_CACHED_MESSAGES; index += 1) {
      messages.push(
        makeMessage(
          `id-${String(index).padStart(4, '0')}`,
          new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString(),
        ),
      );
    }

    const result = appendChatMessage(
      messages,
      makeMessage('id-new', new Date(Date.UTC(2026, 0, 1, 0, 5, 0)).toISOString()),
    );

    expect(result).toHaveLength(MAX_CACHED_MESSAGES);
    expect(result[0]?.id).toBe('id-0001');
    expect(result.at(-1)?.id).toBe('id-new');
  });

  it('does not mutate the current list', () => {
    const current = [makeMessage('a', '2026-01-01T10:00:00.000Z')];
    appendChatMessage(current, makeMessage('b', '2026-01-01T10:01:00.000Z'));

    expect(current).toHaveLength(1);
  });
});

describe('getChatAuthorName', () => {
  it('returns nick without clan', () => {
    expect(getChatAuthorName({ id: '1', nick: 'Hero' })).toBe('Hero');
  });

  it('returns prefixed name with clan', () => {
    expect(getChatAuthorName({ id: '1', nick: 'Hero', clan: 'Knights' })).toBe('[Knights] Hero');
  });
});

describe('getChatPreviewText', () => {
  it('returns empty placeholder when there are no messages', () => {
    expect(getChatPreviewText([])).toBe(CHAT_PREVIEW_EMPTY);
    expect(getChatPreviewText([])).toBe('Чат');
  });

  it('uses the latest message and collapses whitespace', () => {
    const messages = [
      makeMessage('old', '2026-01-01T10:00:00.000Z', { text: 'old' }),
      makeMessage('new', '2026-01-01T10:01:00.000Z', {
        author: { id: '2', nick: 'Mage', clan: 'Clan' },
        text: '  hello\n\nworld\t!  ',
      }),
    ];

    expect(getChatPreviewText(messages)).toBe('Mage: hello world !');
  });
});

describe('formatChatTime', () => {
  it('formats local time with zero padding for today', () => {
    const now = new Date(2026, 0, 2, 15, 30);
    const early = new Date(2026, 0, 2, 9, 5).toISOString();
    const midnight = new Date(2026, 0, 2, 0, 0).toISOString();
    const late = new Date(2026, 0, 2, 23, 59).toISOString();

    expect(formatChatTime(early, now)).toBe('09:05');
    expect(formatChatTime(midnight, now)).toBe('00:00');
    expect(formatChatTime(late, now)).toBe('23:59');
  });

  it('adds DD.MM for other calendar dates', () => {
    const now = new Date(2026, 0, 10, 12, 0);
    const earlierDay = new Date(2026, 0, 2, 9, 5).toISOString();
    const previousYear = new Date(2025, 11, 31, 23, 59).toISOString();
    const laterDay = new Date(2026, 1, 1, 0, 0).toISOString();

    expect(formatChatTime(earlierDay, now)).toBe('09:05 02.01');
    expect(formatChatTime(previousYear, now)).toBe('23:59 31.12');
    expect(formatChatTime(laterDay, now)).toBe('00:00 01.02');
  });

  it('compares year, month and day separately', () => {
    const now = new Date(2026, 0, 2, 12, 0);

    expect(formatChatTime(new Date(2025, 0, 2, 9, 5).toISOString(), now)).toBe('09:05 02.01');
    expect(formatChatTime(new Date(2026, 1, 2, 9, 5).toISOString(), now)).toBe('09:05 02.02');
    expect(formatChatTime(new Date(2026, 0, 3, 9, 5).toISOString(), now)).toBe('09:05 03.01');
  });

  it('keeps HH:MM for an earlier message on the same local day', () => {
    const message = new Date(2026, 0, 2, 0, 1).toISOString();

    expect(formatChatTime(message, new Date(2026, 0, 2, 23, 59))).toBe('00:01');
    expect(formatChatTime(message, new Date(2026, 0, 2, 0, 2))).toBe('00:01');
    expect(formatChatTime(message, new Date(2026, 0, 3, 0, 0))).toBe('00:01 02.01');
  });

  it('returns empty string for invalid date', () => {
    const now = new Date(2026, 0, 2, 12, 0);

    expect(formatChatTime('', now)).toBe('');
    expect(formatChatTime('not-a-date', now)).toBe('');
  });
});

describe('getMsUntilNextLocalMidnight', () => {
  it('returns the delay to the next local midnight', () => {
    const now = new Date(2026, 0, 2, 23, 30, 0, 0);

    expect(getMsUntilNextLocalMidnight(now)).toBe(30 * 60 * 1000);
  });

  it('handles month and year boundaries', () => {
    expect(getMsUntilNextLocalMidnight(new Date(2025, 11, 31, 23, 0))).toBe(60 * 60 * 1000);
    expect(getMsUntilNextLocalMidnight(new Date(2026, 0, 31, 12, 0))).toBe(12 * 60 * 60 * 1000);
  });

  it('returns a full day right at local midnight', () => {
    expect(getMsUntilNextLocalMidnight(new Date(2026, 0, 3, 0, 0))).toBe(24 * 60 * 60 * 1000);
  });
});

describe('isChatTickerHidden', () => {
  it.each(['#/game/123', '/game/abc', '#/game', '/game'])('returns true for %s', (path: string) => {
    expect(isChatTickerHidden(path)).toBe(true);
  });

  it.each(['#/character', '#/lobby/arena', '#/gamex', '/gamex', '', '/'])(
    'returns false for %s',
    (path: string) => {
      expect(isChatTickerHidden(path)).toBe(false);
    },
  );
});

describe('isChatNearBottom', () => {
  it('uses the default threshold', () => {
    expect(
      isChatNearBottom({
        scrollHeight: 1000,
        scrollTop: 1000 - 300 - CHAT_BOTTOM_THRESHOLD_PX,
        clientHeight: 300,
      }),
    ).toBe(true);
    expect(
      isChatNearBottom({
        scrollHeight: 1000,
        scrollTop: 1000 - 300 - CHAT_BOTTOM_THRESHOLD_PX - 1,
        clientHeight: 300,
      }),
    ).toBe(false);
  });

  it('supports a custom threshold', () => {
    const metrics = { scrollHeight: 1000, scrollTop: 670, clientHeight: 300 };
    expect(isChatNearBottom(metrics, 40)).toBe(true);
    expect(isChatNearBottom(metrics, 20)).toBe(false);
  });
});

describe('wasChatTrimmed', () => {
  it('returns true only when both oldest ids exist and differ', () => {
    expect(wasChatTrimmed('a', 'b')).toBe(true);
    expect(wasChatTrimmed('a', 'a')).toBe(false);
    expect(wasChatTrimmed(undefined, 'a')).toBe(false);
    expect(wasChatTrimmed('a', undefined)).toBe(false);
    expect(wasChatTrimmed(undefined, undefined)).toBe(false);
  });
});
