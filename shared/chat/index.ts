import * as v from 'valibot';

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
// biome-ignore lint/suspicious/noControlCharactersInRegex: intentionally filter C0 control characters and DEL
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/g;

export function sanitizeChatText(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(CONTROL_CHARS, (char) => (char === '\n' || char === '\t' ? char : ''))
    .replace(INVISIBLE_CHARS, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export type ChatTextValidation = { ok: true; text: string } | { ok: false; error: string };

export const ChatTextSchema = v.pipe(
  v.string(),
  v.transform(sanitizeChatText),
  v.nonEmpty('Сообщение не может быть пустым'),
  v.check(
    (text) => [...text].length <= CHAT_MESSAGE_MAX_LENGTH,
    `Сообщение слишком длинное (максимум ${CHAT_MESSAGE_MAX_LENGTH} символов)`,
  ),
);

export function validateChatText(raw: unknown): ChatTextValidation {
  if (typeof raw !== 'string') {
    return { ok: false, error: 'Сообщение не может быть пустым' };
  }

  const result = v.safeParse(ChatTextSchema, raw);
  if (result.success) {
    return { ok: true, text: result.output };
  }

  return { ok: false, error: result.issues[0]?.message ?? 'Сообщение не может быть пустым' };
}
