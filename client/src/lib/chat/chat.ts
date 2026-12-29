import type { ChatAuthor, ChatMessage } from '@fwo/shared';

export const MAX_CACHED_MESSAGES = 200;
export const CHAT_BOTTOM_THRESHOLD_PX = 40;
export const CHAT_PREVIEW_EMPTY = 'Чат';

const compareChatMessages = (a: ChatMessage, b: ChatMessage): number => {
  const timeDiff = Date.parse(a.createdAt) - Date.parse(b.createdAt);
  if (!Number.isNaN(timeDiff) && timeDiff !== 0) {
    return timeDiff;
  }
  return a.id.localeCompare(b.id);
};

// Dedup by id (later entry wins), sort ascending by createdAt (tie-break by id).
export const mergeChatMessages = (
  current: ChatMessage[],
  incoming: ChatMessage[],
): ChatMessage[] => {
  const byId = new Map<string, ChatMessage>();
  for (const message of current) {
    byId.set(message.id, message);
  }
  for (const message of incoming) {
    byId.set(message.id, message);
  }
  return [...byId.values()].sort(compareChatMessages);
};

// merge + keep only last MAX_CACHED_MESSAGES
export const appendChatMessage = (current: ChatMessage[], message: ChatMessage): ChatMessage[] =>
  mergeChatMessages(current, [message]).slice(-MAX_CACHED_MESSAGES);

export const getChatAuthorName = (author: ChatAuthor): string =>
  author.clan ? `[${author.clan}] ${author.nick}` : author.nick;

// Latest message preview for the peek ticker: if no messages -> CHAT_PREVIEW_EMPTY;
// otherwise `${latest.author.nick}: ${latest.text.replace(/\s+/g, ' ').trim()}`.
export const getChatPreviewText = (messages: ChatMessage[]): string => {
  const latest = messages.at(-1);
  if (!latest) {
    return CHAT_PREVIEW_EMPTY;
  }
  return `${latest.author.nick}: ${latest.text.replace(/\s+/g, ' ').trim()}`;
};

// Local time HH:MM for today, HH:MM DD.MM for other calendar dates; returns '' for invalid date.
export const formatChatTime = (iso: string, now: Date = new Date()): string => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  const time = `${hours}:${minutes}`;
  const isSameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (isSameDay) {
    return time;
  }
  const day = String(date.getDate()).padStart(2, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  return `${time} ${day}.${month}`;
};

// Milliseconds from `now` until the next local midnight (used to refresh chat date labels).
export const getMsUntilNextLocalMidnight = (now: Date = new Date()): number => {
  const nextMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  return nextMidnight.getTime() - now.getTime();
};

// Peek ticker is hidden on battle screens. True for hash/path starting with /game or #/game
// followed by end of string or '/'; false otherwise.
export const isChatTickerHidden = (path: string): boolean => /^#?\/game(\/|$)/.test(path);

export const isChatNearBottom = (
  {
    scrollHeight,
    scrollTop,
    clientHeight,
  }: { scrollHeight: number; scrollTop: number; clientHeight: number },
  thresholdPx = CHAT_BOTTOM_THRESHOLD_PX,
): boolean => scrollHeight - scrollTop - clientHeight <= thresholdPx;

export const wasChatTrimmed = (
  previousOldestId: string | undefined,
  nextOldestId: string | undefined,
): boolean =>
  previousOldestId !== undefined && nextOldestId !== undefined && previousOldestId !== nextOldestId;
