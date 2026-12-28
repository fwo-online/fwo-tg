export const CHAT_GLOBAL_CHANNEL = 'global' as const;
export type ChatChannel = 'global' | `game:${string}`;
export const CHAT_MESSAGE_MAX_LENGTH = 500;
export const CHAT_HISTORY_PAGE_SIZE = 30;
export const CHAT_RATE_LIMIT_MAX = 10;
export const CHAT_RATE_LIMIT_WINDOW_MS = 60_000;

export type ChatAuthor = { id: string; nick: string; clan?: string };
export type ChatMessage = {
  id: string;
  channel: ChatChannel;
  author: ChatAuthor;
  text: string;
  createdAt: string; // ISO string
};
export type ChatHistoryPayload = {
  channel: ChatChannel;
  messages: ChatMessage[];
  hasMore: boolean;
};

export const isChatChannel = (value: unknown): value is ChatChannel =>
  value === CHAT_GLOBAL_CHANNEL ||
  (typeof value === 'string' && /^game:[A-Za-z0-9_-]+$/.test(value));

export const isGlobalChatChannel = (channel: ChatChannel) => channel === CHAT_GLOBAL_CHANNEL;

export const getChatRoom = (channel: ChatChannel) => `chat:${channel}`;

const INVISIBLE_CHARS = /[\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]/g;

const stripControlChars = (text: string): string => {
  let result = '';
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    const isControl = (code <= 0x1f && code !== 0x0a && code !== 0x09) || code === 0x7f;
    if (!isControl) {
      result += char;
    }
  }
  return result;
};

export function sanitizeChatText(text: string): string {
  return stripControlChars(text.replace(/\r\n?/g, '\n'))
    .replace(INVISIBLE_CHARS, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export type ChatTextValidation = { ok: true; text: string } | { ok: false; error: string };

export function validateChatText(raw: unknown): ChatTextValidation {
  if (typeof raw !== 'string') {
    return { ok: false, error: 'Сообщение не может быть пустым' };
  }

  const text = sanitizeChatText(raw);
  if (!text) {
    return { ok: false, error: 'Сообщение не может быть пустым' };
  }

  if ([...text].length > CHAT_MESSAGE_MAX_LENGTH) {
    return {
      ok: false,
      error: `Сообщение слишком длинное (максимум ${CHAT_MESSAGE_MAX_LENGTH} символов)`,
    };
  }

  return { ok: true, text };
}
