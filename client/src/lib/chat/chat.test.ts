import { describe, expect, it } from 'bun:test';
import type { ChatAuthor, ChatMessage } from '@fwo/shared';
import {
  appendChatMessage,
  CHAT_BOTTOM_THRESHOLD_PX,
  CHAT_PREVIEW_EMPTY,
  formatChatTime,
  getChatAuthorName,
  getChatPreviewText,
  isChatNearBottom,
  isChatTickerHidden,
  MAX_CACHED_MESSAGES,
  mergeChatMessages,
  SWIPE_CLOSE_THRESHOLD_PX,
  shouldCloseDrawerOnSwipe,
  shouldStartDrawerDrag,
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
  it('formats local time with zero padding', () => {
    const early = new Date(2026, 0, 2, 9, 5).toISOString();
    const midnight = new Date(2026, 0, 2, 0, 0).toISOString();
    const late = new Date(2026, 0, 2, 23, 59).toISOString();

    expect(formatChatTime(early)).toBe('09:05');
    expect(formatChatTime(midnight)).toBe('00:00');
    expect(formatChatTime(late)).toBe('23:59');
  });

  it('returns empty string for invalid date', () => {
    expect(formatChatTime('')).toBe('');
    expect(formatChatTime('not-a-date')).toBe('');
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

describe('shouldCloseDrawerOnSwipe', () => {
  it('uses the default threshold', () => {
    expect(shouldCloseDrawerOnSwipe(0)).toBe(false);
    expect(shouldCloseDrawerOnSwipe(-10)).toBe(false);
    expect(shouldCloseDrawerOnSwipe(SWIPE_CLOSE_THRESHOLD_PX - 1)).toBe(false);
    expect(shouldCloseDrawerOnSwipe(SWIPE_CLOSE_THRESHOLD_PX)).toBe(true);
    expect(shouldCloseDrawerOnSwipe(SWIPE_CLOSE_THRESHOLD_PX + 100)).toBe(true);
  });

  it('supports a custom threshold', () => {
    expect(shouldCloseDrawerOnSwipe(30, 40)).toBe(false);
    expect(shouldCloseDrawerOnSwipe(40, 40)).toBe(true);
    expect(shouldCloseDrawerOnSwipe(120, 100)).toBe(true);
  });
});

describe('shouldStartDrawerDrag', () => {
  it('returns false when the target is or is inside a button', () => {
    const buttonTarget = { closest: (selector: string) => (selector === 'button' ? {} : null) };
    expect(shouldStartDrawerDrag(buttonTarget as unknown as EventTarget)).toBe(false);
  });

  it('returns true when the target is not inside a button', () => {
    const headerTarget = { closest: () => null };
    expect(shouldStartDrawerDrag(headerTarget as unknown as EventTarget)).toBe(true);
  });

  it('returns true when the target has no closest method or is null', () => {
    expect(shouldStartDrawerDrag({} as EventTarget)).toBe(true);
    expect(shouldStartDrawerDrag(null)).toBe(true);
  });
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
